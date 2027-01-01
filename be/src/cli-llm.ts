#!/usr/bin/env node
// Opt-in LLM-backed remediation CLI entry point.
//   DRIFTLOCK_MODEL=gpt-4o-mini OPENAI_API_KEY=... node --experimental-strip-types src/cli-llm.ts <repo> --watch=<spec> --baseline <file> --base <rev> --test "<cmd>"
import { httpFetcher } from "./observer/fetchSource.ts";
import { parseObserveArgs } from "./observer/args.ts";
import { runFix } from "./agent/fixRun.ts";
import { OpenAIModelAdapter } from "./agent/model/openai.ts";

function flag(argv: readonly string[], name: string): string | null {
    const i = argv.indexOf(`--${name}`);
    if (i >= 0 && argv[i + 1] && !argv[i + 1]?.startsWith("--"))
        return argv[i + 1] as string;
    const eq = argv.find((a) => a.startsWith(`--${name}=`));
    return eq ? (eq as string).slice(name.length + 3) : null;
}

async function main(argv: readonly string[]): Promise<number> {
    const base = flag(argv, "base");
    const test = flag(argv, "test") ?? "npm test";
    const model =
        flag(argv, "model") ?? process.env["INIFORE_MODEL"] ?? "gpt-4o-mini";
    const adapter = new OpenAIModelAdapter();
    const res = await runFix(
        {
            ...parseObserveArgs(argv),
            agent: null,
            base,
            test,
            maxRounds: 3,
            allowDirty: argv.includes("--allow-dirty"),
            prepareOnly: false,
            model: { adapter, model },
            onEvent: (e) => {
                if (
                    e.detail?.event === "model.response" ||
                    e.detail?.event === "model.error"
                ) {
                    console.log(
                        `[model] ${e.detail.event} turn=${e.turn} ${JSON.stringify(e.detail ?? {})}`,
                    );
                }
            },
        },
        httpFetcher,
    );
    return res.code;
}

process.exitCode = await main(process.argv.slice(2));
