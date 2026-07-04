import axios from "axios";
import { HttpsProxyAgent } from 'https-proxy-agent';
import { url } from "inspector";
import process from "process";

const agent = new HttpsProxyAgent(process.env.PROXY_URL!);

export const scrapeGithub = async (githubUsername: string) => {
    const userRepos = await axios.get(`https://api.github.com/users/${githubUsername}/repos`, {
        httpsAgent: agent,
    })
    const filteredRepos = userRepos.data.map((x: any) => ({
        description: x.description,
        fullName: x.full_name,
        starCount: x.stargazers_count,
        name: x.name

    }))
    return filteredRepos;

}