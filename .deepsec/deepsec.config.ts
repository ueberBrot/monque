import { defineConfig } from "deepsec/config";

export default defineConfig({
  ai: { mode: "local", provider: "local" },
  defaultAgent: "claude",
  defaultModel: "claude-opus-5-6",
  defaultThinkingLevel: "high",
  projects: [{ id: "monque", root: ".." }],
});
