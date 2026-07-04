import { useState } from "react"
import { Button } from "./ui/button"
import { Input } from "./ui/input"
import { useNavigate, useSearchParams } from "react-router-dom";
import { Axis3DIcon, LineChart } from "lucide-react";
import { Toast } from "@base-ui/react";
import { toast } from "sonner";
import axios from "axios";
import { BACKEND_URL } from "@/lib/config";

export const Form = () => {
    const [github, setGithub] = useState(null);
    const [loading, setLoading] = useState(false);
    const navigate = useNavigate();

    async function onSubmit() {
        if (!github) {
            toast("please input valid urls")
            return
        }
        setLoading(true)
        try {
            const response = await axios.post(`${BACKEND_URL}/api/v1/pre-interview`, {
                github: github.trim(),
            });

            navigate(`/interview/${response.data.id}`);

        } catch (e) {
            toast("Something went wrong starting your interview. Please try again.");
            setLoading(false);
        }
    }



    return <div className='flex flex-col items-center justify-center min-h-screen gap-4 p-8 bg-background'>
        <h1 className='text-3xl font-bold tracking-tight text-foreground'>Ai interviewer</h1>
        <div className='flex flex-col w-full max-w-sm gap-4'>
            <Input value={github} onChange={(e) => { setGithub(e.target.value) }} type="url" placeholder="Github link" />
            <Button disabled={loading} onClick={onSubmit} type="submit" className="w-full">{loading ? ("Starting...") : ("Start interview")}</Button>
        </div>
    </div>
}

