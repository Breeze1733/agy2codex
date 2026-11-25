import { fileURLToPath } from "node:url";

const config = {
  mcpServers: {
    agy2codex: {
      type: "stdio",
      command: process.execPath,
      args: ["--disable-warning=ExperimentalWarning", fileURLToPath(new URL("./server.mjs", import.meta.url))],
    },
  },
};

console.log(JSON.stringify(config, null, 2));
