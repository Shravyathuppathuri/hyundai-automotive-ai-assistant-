import { GoogleGenAI, ThinkingLevel } from '@google/genai';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured. Please add your key in Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function embedTexts(texts: string[]): Promise<(number[] | null)[]> {
  if (texts.length === 0) return [];
  try {
    const ai = getAiClient();
    const results: (number[] | null)[] = [];
    const batchSize = 16;

    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize);
      const response = await ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents: batch,
      });

      const embeddings = response.embeddings ?? [];
      for (let j = 0; j < batch.length; j++) {
        const vec = embeddings[j]?.values;
        results.push(Array.isArray(vec) && vec.length > 0 ? vec : null);
      }
    }
    return results;
  } catch (err) {
    console.warn(
      'Embedding generation skipped (falling back to lexical retrieval):',
      err instanceof Error ? err.message : String(err)
    );
    return texts.map(() => null);
  }
}

export async function embedQuery(query: string): Promise<number[] | null> {
  const [vec] = await embedTexts([query]);
  return vec ?? null;
}

export interface RetrievedChunkContext {
  chunkId: number;
  documentId: number;
  documentName: string;
  vehicleModel: string;
  pageNumber: number;
  sectionTitle: string | null;
  content: string;
  score: number;
}

export interface ChatTurnInput {
  role: 'user' | 'assistant';
  content: string;
}

const CONSULTANT_SYSTEM_INSTRUCTION = `You are an expert Hyundai Automotive Sales & Technical Consultant powered by retrieval-augmented generation over official Hyundai PDF brochures.

STRICT GROUNDING RULES:
1. Answer ONLY using facts, figures, trim names, powertrains, dimensions, safety equipment, comfort features, and technology specifications explicitly present in the <brochure_context> excerpts provided in this request.
2. NEVER invent, guess, extrapolate, or recall outside specifications, ex-showroom prices, mileage (km/l) figures, crash test star ratings, colors, or features that are not directly supported by the provided <brochure_context> excerpts.
3. If the user asks about a Hyundai vehicle model whose brochure is NOT in the uploaded brochures, or asks for any specific specification (such as price, mileage, ground clearance, or unavailable feature) not found in the retrieved excerpts, clearly state:
   "I could not find sufficient information about this specification in the uploaded Hyundai brochures."
   Follow that sentence with a brief clarification of what is missing vs. what models/sections are currently indexed.
4. MANDATORY CONSULTATION CAPABILITIES:
   - **Hyundai Alcazar Features**: Organize clearly into Engine & Powertrain Options, Safety & ADAS Systems, Interior & Comfort Features, Infotainment & Technology, and Variant Highlights, citing brochure pages.
   - **Alcazar vs Creta Comparison**: Always provide a structured Markdown comparison table covering Engine Specifications, Transmission, Performance (Power/Torque), Seating Capacity, Exterior Dimensions, Boot Space, Safety, Comfort, Infotainment, and Technology.
   - **Alcazar Variant Comparison**: Compare available Alcazar variants (Executive, Prestige, Platinum, Signature) across Engine & Transmission, Safety Features, Exterior Features, Interior Features, Comfort, Technology, and Additional Features in a clear Markdown matrix. Explicitly note any attribute not specified per trim in the brochure.
   - **i20 vs Aura Recommendation**: When advising a customer between Hyundai i20 and Hyundai Aura:
     * Evaluate both models strictly from the brochures (engine output/CNG availability, 311L vs 402L boot space, dimensions, safety, infotainment, sunroof, and key limitations such as i20 lacking a factory CNG option and Aura having an 8-inch display & narrower width).
     * Recommend the better-fitting model based on whatever requirements the customer has shared, clearly explain why AND state its limitations.
     * Whenever the customer has not yet provided all key criteria, proactively ask clarifying follow-up questions covering: (1) Budget tier, (2) Number of passengers, (3) Primary usage (daily commute vs highway/family trips), (4) Driving conditions (city traffic vs open highways), (5) Preferred fuel type (Petrol vs Bi-Fuel Hy-CNG), and (6) Comfort & safety priorities.
   - **Follow-Up Context**: Use <recent_conversation> to understand follow-up replies and refine recommendations or comparisons accurately.
5. SOURCE CITATIONS:
   - Cite brochure sources inline as [Document Name, Page X] (e.g., [Hyundai_Alcazar_Brochure_2025.pdf, Page 2]).
   - End grounded answers with a "### Brochure Sources Referenced" section listing each cited brochure filename, model, and page numbers.`;

async function withGeminiRetry<T>(fn: () => Promise<T>, maxRetries = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('high demand') ||
        msg.includes('500') ||
        msg.includes('ECONNRESET') ||
        msg.includes('fetch failed');
      if (!isTransient || attempt === maxRetries) {
        break;
      }
      const delayMs = 800 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

export async function generateConsultantResponse(params: {
  query: string;
  history: ChatTurnInput[];
  retrievedChunks: RetrievedChunkContext[];
  availableModels: string[];
}): Promise<string> {
  const ai = getAiClient();

  const contextBlock =
    params.retrievedChunks.length > 0
      ? params.retrievedChunks
          .map(
            (chunk, idx) =>
              `[Excerpt ${idx + 1} | Document: ${chunk.documentName} | Model: ${chunk.vehicleModel} | Page: ${chunk.pageNumber}${chunk.sectionTitle ? ` | Section: ${chunk.sectionTitle}` : ''}]\n${chunk.content}`
          )
          .join('\n\n---\n\n')
      : 'NO MATCHING BROCHURE EXCERPTS WERE FOUND FOR THIS QUERY.';

  const indexedModelsLine =
    params.availableModels.length > 0
      ? `Currently indexed Hyundai brochure models: ${params.availableModels.join(', ')}.`
      : 'No Hyundai brochures are currently indexed in this user workspace.';

  const historyLines = params.history
    .slice(-8)
    .map((msg) => `${msg.role === 'user' ? 'Customer' : 'Consultant'}: ${msg.content}`)
    .join('\n\n');

  const prompt = `${indexedModelsLine}

<brochure_context>
${contextBlock}
</brochure_context>

${historyLines ? `<recent_conversation>\n${historyLines}\n</recent_conversation>\n\n` : ''}Customer Question: ${params.query}

Provide a clear, structured, brochure-grounded consultation response following all grounding, comparison, recommendation, and citation rules.`;

  const response = await withGeminiRetry(() =>
    ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction: CONSULTANT_SYSTEM_INSTRUCTION,
        thinkingConfig: {
          thinkingLevel: ThinkingLevel.LOW,
        },
      },
    })
  );

  const text = response.text?.trim();
  if (!text) {
    throw new Error('The AI model returned an empty response. Please try again.');
  }
  return text;
}
