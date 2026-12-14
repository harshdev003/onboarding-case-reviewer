import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db/database.js";
import { AnthropicReasoner } from "./llm/reasoner.js";

const cfg = loadConfig();
const { app } = createApp({
  db: openDatabase(cfg.DATABASE_FILE),
  clientOrigin: cfg.CLIENT_ORIGIN,
  samplesDir: fileURLToPath(new URL("../../samples", import.meta.url)),
  reasoner: cfg.AI_PROVIDER === "anthropic" ? new AnthropicReasoner(cfg.ANTHROPIC_API_KEY!, cfg.ANTHROPIC_MODEL) : null,
  supervisor: {
    maxAttempts: cfg.AGENT_MAX_ATTEMPTS,
    agentTimeoutMs: cfg.AGENT_TIMEOUT_MS,
    backoffMs: 200,
    autoApproveMinConfidence: cfg.AUTO_APPROVE_MIN_CONFIDENCE,
    maxAgentInvocations: 10,
  },
});
app.listen(cfg.API_PORT, () => console.log(`API listening on http://localhost:${cfg.API_PORT} (reasoning: ${cfg.AI_PROVIDER})`));
