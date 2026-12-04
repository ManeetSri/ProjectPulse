/** What any AI provider has to do. Workflows never talk to a provider directly. */
export type Generation = { text: string; inputTokens: number | null; outputTokens: number | null };

export interface AIProvider {
  readonly name: string;
  readonly model: string;
  /** One JSON answer shaped by the schema. Throws AIError. */
  generate(request: { system: string; prompt: string; schema: unknown; signal?: AbortSignal }): Promise<Generation>;
  /** Asks about the model without generating, so checking costs no allowance. Throws AIError. */
  check(): Promise<void>;
}
