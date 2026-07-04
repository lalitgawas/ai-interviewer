import { BACKEND_URL, WS_URL } from "@/lib/config";
import axios from "axios";
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom"

export const Interview = () => {
    const { id } = useParams();
    const [loading, setLoading] = useState(true);
    const [socket, setSocket] = useState<WebSocket | null>(null);

    useEffect(() => {
        // We use an internal async function inside useEffect
        const startInterview = async () => {
            try {
                await axios.post(`${BACKEND_URL}/interview/${id}`);

                const ws = new WebSocket(`${WS_URL}/interview/${id}`)
                ws.onopen = () => {
                    setSocket(ws);
                }
                setLoading(false);
            } catch (e) {
                console.error(e);
            }
        };

        if (id) {
            startInterview();
        }
    }, [id]);

    if (loading) return <div>Starting interview session...</div>;

    return (
        <div>
            <StartRecording socket={socket} />
        </div>
    )
}

export const StartRecording = ({ socket }: { socket: WebSocket | null }) => {
    useEffect(() => {
        if (!socket) return;

        let audioContext: AudioContext;
        let playbackContext: AudioContext;
        let processor: AudioWorkletNode;
        let source: MediaStreamAudioSourceNode;
        let stream: MediaStream;
        let nextPlayTime = 0; // Ensures smooth playback of audio chunks

        const startAudio = async () => {
            try {
                stream = await navigator.mediaDevices.getUserMedia({ audio: true });

                audioContext = new AudioContext({ sampleRate: 16000 }); // Gemini requires 16kHz!
                playbackContext = new AudioContext({ sampleRate: 24000 }); // Gemini output is typically 24kHz

                const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
                if (SpeechRecognition) {
                    const recognition = new SpeechRecognition();
                    recognition.continuous = true;
                    recognition.interimResults = false;
                    recognition.onresult = (event: any) => {
                        const transcript = event.results[event.results.length - 1][0].transcript;
                        if (socket.readyState === WebSocket.OPEN) {
                            socket.send(JSON.stringify({ type: "user_transcript", text: transcript }));
                        }
                    };
                    recognition.start();
                }

                source = audioContext.createMediaStreamSource(stream);

                const workletCode = `
                    class RecorderProcessor extends AudioWorkletProcessor {
                    process(inputs, outputs, parameters) {
                        const input = inputs[0];
                        if (input.length > 0) {
                        const channelData = input[0];
                        if (channelData && channelData.length > 0) {
                            this.port.postMessage(channelData);
                        }
                        }
                        return true;
                    }
                    }
                    registerProcessor('recorder.worklet', RecorderProcessor);
                    `;
                const blob = new Blob([workletCode], { type: 'application/javascript' });
                const workletUrl = URL.createObjectURL(blob);
                await audioContext.audioWorklet.addModule(workletUrl);

                processor = new AudioWorkletNode(audioContext, 'recorder.worklet');

                // 3. Capture audio chunks as you speak
                processor.port.onmessage = (e) => {
                    const inputData = e.data;

                    // Convert Float32 audio to 16-bit PCM (Gemini requirement)
                    const pcmData = new Int16Array(inputData.length);
                    for (let i = 0; i < inputData.length; i++) {
                        pcmData[i] = Math.max(-1, Math.min(1, inputData[i])) * 32767;
                    }

                    // Convert to Base64 and send to your backend via WebSocket
                    const base64Audio = btoa(String.fromCharCode(...new Uint8Array(pcmData.buffer)));
                    if (socket.readyState === WebSocket.OPEN) {
                        socket.send(base64Audio);
                    }
                };

                source.connect(processor);
                processor.connect(audioContext.destination);

                // Handle incoming audio from Gemini via WebSocket
                socket.onmessage = (event) => {
                    const base64Data = event.data;

                    if (playbackContext.state === 'suspended') {
                        playbackContext.resume();
                    }

                    // Decode base64 to binary string
                    const binaryString = atob(base64Data);
                    const buffer = new ArrayBuffer(binaryString.length);
                    const view = new Uint8Array(buffer);
                    for (let i = 0; i < binaryString.length; i++) {
                        view[i] = binaryString.charCodeAt(i);
                    }

                    // Convert to Int16 PCM and then Float32 for Web Audio API
                    const pcmData = new Int16Array(buffer);
                    const float32Data = new Float32Array(pcmData.length);
                    for (let i = 0; i < pcmData.length; i++) {
                        float32Data[i] = pcmData[i] / 32768.0;
                    }

                    // Create an audio buffer and play it
                    const audioBuffer = playbackContext.createBuffer(1, float32Data.length, 24000);
                    audioBuffer.getChannelData(0).set(float32Data);

                    const playSource = playbackContext.createBufferSource();
                    playSource.buffer = audioBuffer;
                    playSource.connect(playbackContext.destination);

                    // Schedule playback to avoid gaps or overlaps
                    const currentTime = playbackContext.currentTime;
                    if (nextPlayTime < currentTime) {
                        nextPlayTime = currentTime;
                    }
                    playSource.start(nextPlayTime);
                    nextPlayTime += audioBuffer.duration;
                };

            } catch (err) {
                console.error("Failed to initialize audio recording:", err);
            }
        };

        startAudio();

        // Cleanup audio resources on unmount or socket change
        return () => {
            if (processor) processor.disconnect();
            if (source) source.disconnect();
            if (audioContext && audioContext.state !== "closed") audioContext.close();
            if (playbackContext && playbackContext.state !== "closed") playbackContext.close();
            if (stream) stream.getTracks().forEach(track => track.stop());
            if (socket) socket.onmessage = null;
        };
    }, [socket]);

    return <div>Recording... (Speak to the AI)</div>
}
