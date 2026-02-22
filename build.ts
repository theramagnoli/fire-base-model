import { $ } from "bun";

await $`rm -rf dist`;

await Bun.build({
    entrypoints: ["./src/index.ts"],
    outdir: "./dist",
    external: [
        "firebase",
        "firebase/app",
        "firebase/firestore",
        "firebase/auth",
        "firebase/storage",
        "firebase/functions",
    ],
    minify: true,
});

await $`bunx tsc --emitDeclarationOnly`;
