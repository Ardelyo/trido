// The actions Trido shares with other agent sites, through its action bridge.
// When another site's assistant calls Trido's network, the bridge loads this module in a
// hidden frame on Trido's origin, which has no board. Only the reads below reach a
// partner's agents. No board, roster or teacher data is shared: the board lives only in
// the teacher's own tab.
import { searchKnowledge, TOPICS } from "../knowledge/search.js";

class BridgeActions {
  /** Every site on the web: the knowledge base is public teaching reference text. */
  static EVERY_SITE = ["*"];

  static registerActions(actions) {
    actions.register(BridgeActions.searchKnowledgeAction());
  }

  static searchKnowledgeAction() {
    return {
      // Same name and input as the page's own action, so the network's instructions fit both.
      name: "search_knowledge",
      description: "Search Trido's teaching knowledge base: Kurikulum Merdeka (fase, CP, TP, modul ajar), Pembelajaran Mendalam, teaching strategies, assessment and Bloom levels, inclusion and accessibility, and subject tips. Returns entries with their source. Changes nothing. Call it before giving curriculum or teaching advice.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["query"],
        properties: {
          query: { type: "string", minLength: 1, maxLength: 200, description: "What to look for, in plain Indonesian or English words." },
          topic: { type: "string", enum: TOPICS, description: "Optional topic filter." },
          limit: { type: "integer", minimum: 1, maximum: 6, description: "How many entries, default 3." },
        },
      },
      execute: (args) => searchKnowledge(args.query, args.topic, args.limit),
    };
  }
}

export const registerActions = BridgeActions.registerActions;
