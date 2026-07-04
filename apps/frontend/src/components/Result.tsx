import { BACKEND_URL } from "@/lib/config";
import axios from "axios";
import { useEffect, useState } from "react";
import { ScrollRestoration, useParams } from "react-router-dom"

interface Result {
    transcript: { type: "Assistant" | "User", content: string, createdAt: Date }[];
    score: number;
    feedback: string,
    status: "Pre" | "InProgress" | "Done"
}

export function Result() {
    const { interviewId } = useParams();
    //   i have to all the messages of mine as well as of the ai assistant and evalute a score of the interview based on the interview held 
    // get the messages and prompt from the backend using the id
    const [result, setResult] = useState<Result>({
        transcript: [],
        score: 0,
        feedback: "",
        status: "Pre"
    });

    useEffect(() => {
        axios.get(`${BACKEND_URL}/api/v1/result/${interviewId}`)
            .then(res => {
                setResult(res.data);
            })

        const intervalId = setInterval(() => {
            axios.get(`${BACKEND_URL}/api/v1/result/${interviewId}`)
                .then(res => {
                    setResult(res.data);
                    if (res.data.status == "Done") {
                        clearInterval(intervalId);
                    }
                })
        }, 5 * 1000);

        return () => clearInterval(intervalId);
    }, [interviewId]);

    return (
        <div>
            {result.status == "Done" ? (
                <div>
                    <h1>Result: {result.score}</h1>
                    <p>{result.feedback}</p>
                    <ul>
                        {result.transcript.map((t, i) => (
                            <li key={i}>
                                {t.type}: {t.content}
                            </li>
                        ))}
                    </ul>
                </div>
            ) : (
                <div>Interview is not done yet</div>
            )}
        </div>
    )
}