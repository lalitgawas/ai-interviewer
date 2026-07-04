
import "dotenv/config";
import express from "express"
import { PreInterviewBody } from "./types.js";
import axios from "axios";
import cors from "cors"
import { scrapeGithub } from "./scrapers/github.js";
import { prisma } from "./db.js"
import { GoogleGenAI, LiveServerMessage, Modality } from '@google/genai';
import WebSocket, { WebSocketServer } from "ws";
import { Session } from "@google/genai";
import { createClient, LiveTranscriptionEvents } from "@deepgram/sdk";
import { calculateResult } from "./result.js"

const app = express();
app.use(cors());

app.use(express.json());


app.post("/api/v1/pre-interview", async (req, res) => {
    const { success, data } = PreInterviewBody.safeParse(req.body);

    if (!success) {
        res.status(411).json({
            message: "invalid urls"
        })
        return
    }

    const githubUrl = data.github.endsWith('/') ? data.github.slice(0, -1) : data.github;

    const githubUsername = githubUrl.split('/').pop()

    const githubData = await scrapeGithub(githubUsername as string);
    console.log("hey there");
    console.log(githubData);

    const interview = await prisma.interview.create({
        data: {
            githubMetadata: JSON.stringify(githubData),
            status: "Pre"
        }
    })



    res.status(200).json({
        id: interview.id
    })

})

app.post("/interview/:id", async (req, res) => {
    const id = req.params.id;
    try {
        const interview = await prisma.interview.findUnique({
            where: { id }
        });

        if (!interview) {
            res.status(404).json({ message: "Interview not found" });
            return;
        }

        const updatedInterview = await prisma.interview.update({
            where: { id },
            data: { status: "InProgress" }
        });

        res.status(200).json({ interview: updatedInterview });
    } catch (e) {
        console.error(e);
        res.status(500).json({ message: "Internal server error" });
    }
});


app.get("/api/v1/result/:interviewId", async (req, res) => {
    const interviewId = req.params.interviewId;
    try {
        const interview = await prisma.interview.findUnique({
            where: { id: interviewId },
            include: {
                conversations: true,
            }
        });

        if (!interview) {
            res.status(404).json({ message: "Interview not found" });
            return;
        }

        res.status(200).json({
            transcript: interview.conversations.map(conv => {
                return {
                    type: conv.type,
                    content: conv.message,
                    createdAt: conv.createdAt
                }
            }),
            score: interview.score,
            feedback: interview.feedback,
            status: interview.status
        });

        if (interview.status != "Done") {
            const result = await calculateResult(interview.conversations)

            await prisma.interview.update({
                where: { id: interviewId },
                data: {
                    score: result.score,
                    feedback: result.feedback,
                    status: "Done"
                }
            })
        }


    } catch (e) {
        console.error(e);
        res.status(500).json({ message: "Internal server error" });
    }
})

const wss = new WebSocketServer({ port: 8081 });

wss.on("connection", async (ws, req) => {
    const url = req.url;
    if (!url?.startsWith('/interview/')) {
        ws.close(1008, 'Invalid URL');
        return;
    }

    const interviewId = url.split('/')[2];
    console.log(`WebSocket connected for interview: ${interviewId}`);

    try {
        const interview = await prisma.interview.findUnique({
            where: {
                id: interviewId!
            }
        });

        let aiTextBuffer = "";
        let aiTextTimeout: NodeJS.Timeout | null = null;

        let userTextBuffer = "";
        let userTextTimeout: NodeJS.Timeout | null = null;

        const deepgram = createClient(process.env.DEEPGRAM_API_KEY!);

        // Deepgram connection for transcribing Gemini's audio
        const dgConnection = deepgram.listen.live({
            model: "nova-2",
            language: "en",
            smart_format: true,
            encoding: "linear16",
            sample_rate: 24000,
        });

        // Deepgram connection for transcribing User's audio
        const userDgConnection = deepgram.listen.live({
            model: "nova-2",
            language: "en",
            smart_format: true,
            encoding: "linear16",
            sample_rate: 16000,
        });

        userDgConnection.on(LiveTranscriptionEvents.Transcript, (data) => {
            const transcript = data.channel.alternatives[0]?.transcript;
            if (transcript) {
                userTextBuffer += transcript + " ";
                if (userTextTimeout) clearTimeout(userTextTimeout);
                userTextTimeout = setTimeout(() => {
                    if (userTextBuffer.trim().length > 0) {
                        prisma.message.create({
                            data: {
                                interviewId: interviewId!,
                                type: "User",
                                message: userTextBuffer.trim(),
                                createdAt: new Date()
                            }
                        }).catch(error => console.error('Error saving user text:', error));
                        userTextBuffer = "";
                    }
                }, 1000);
            }
        });

        userDgConnection.on(LiveTranscriptionEvents.Error, (err) => {
            console.error('User Deepgram error:', err);
        });

        dgConnection.on(LiveTranscriptionEvents.Open, () => {
            console.log('Deepgram connection opened');
        });

        dgConnection.on(LiveTranscriptionEvents.Transcript, (data) => {
            const transcript = data.channel.alternatives[0]?.transcript;
            if (transcript) {
                aiTextBuffer += transcript + " ";
                if (aiTextTimeout) clearTimeout(aiTextTimeout);
                aiTextTimeout = setTimeout(() => {
                    if (aiTextBuffer.trim().length > 0) {
                        prisma.message.create({
                            data: {
                                interviewId: interviewId!,
                                type: "Assistant",
                                message: aiTextBuffer.trim(),
                                createdAt: new Date()
                            }
                        }).catch(error => console.error('Error saving AI text:', error));
                        aiTextBuffer = "";
                    }
                }, 1000);
            }
        });

        dgConnection.on(LiveTranscriptionEvents.Error, (err) => {
            console.error('Deepgram error:', err);
        });

        const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_KEY! });
        const model = 'gemini-3.1-flash-live-preview';

        let systemInstructionText = `You are an expert technical interviewer.`;
        if (interview && interview.githubMetadata) {
            systemInstructionText += ` You are conducting an interview based on the following GitHub profile data: ${interview.githubMetadata}. Ask technical questions about their projects, languages, and skills.`;
        }

        const config = {
            responseModalities: [Modality.AUDIO],
            systemInstruction: { parts: [{ text: systemInstructionText }] }
        };

        const session = await ai.live.connect({
            model: model,
            config: config,
            callbacks: {
                onopen: () => console.log('Gemini Live API connected'),
                onmessage: (message: any) => {
                    const parts = message.serverContent?.modelTurn?.parts;

                    if (parts) {
                        for (const part of parts) {
                            if (part.inlineData?.mimeType?.startsWith("audio/pcm")!) {
                                const audioBase64 = part.inlineData.data!;
                                const audioBuffer = Buffer.from(audioBase64, "base64");

                                // Send to Deepgram for STT
                                if (dgConnection.getReadyState() === 1) {
                                    dgConnection.send(audioBuffer as any);
                                }

                                // Forward to frontend for playback
                                if (ws.readyState === ws.OPEN) {
                                    ws.send(audioBase64);
                                }
                            }
                        }
                    }

                    if (message.serverContent?.turnComplete) {
                        // Send 1 second of silence to force Deepgram to flush the transcript
                        const silence = Buffer.alloc(48000); // 24000 samples/sec * 2 bytes/sample
                        if (dgConnection.getReadyState() === 1) {
                            dgConnection.send(silence as any);
                        }
                    }
                },
                onerror: (e) => console.error('Gemini Live Error:', e.message),
                onclose: (e) => console.log('Gemini Live Closed:', e.reason),
            }
        });

        ws.on("message", (data) => {
            const dataString = data.toString();

            if (dataString.startsWith("{")) {
                try {
                    const parsed = JSON.parse(dataString);
                    if (parsed.type === "user_transcript") {
                        prisma.message.create({
                            data: {
                                interviewId: interviewId!,
                                type: "User",
                                message: parsed.text,
                                createdAt: new Date()
                            }
                        }).catch(error => console.error('Error saving user text:', error));
                        return;
                    }
                } catch (e) { }
            }

            const base64Audio = dataString;

            // Forward user audio to Deepgram for highly accurate STT
            const audioBuffer = Buffer.from(base64Audio, "base64");
            if (userDgConnection.getReadyState() === 1) {
                userDgConnection.send(audioBuffer as any);
            }

            session.sendRealtimeInput({
                audio: {
                    mimeType: "audio/pcm;rate=16000",
                    data: base64Audio
                }
            });
        });

        ws.on("close", () => {
            console.log(`WebSocket disconnected for interview: ${interviewId}`);
            session.close();
            if (dgConnection) {
                dgConnection.requestClose();
            }
            if (userDgConnection) {
                userDgConnection.requestClose();
            }
        });

    } catch (err) {
        console.error("Failed to connect to Gemini Live:", err);
        ws.close(1011, "Failed to connect to AI");
    }
});

app.listen(3001, () => {
    console.log("connected backend on 3001");
    console.log("WebSocket server listening on 8081");
});