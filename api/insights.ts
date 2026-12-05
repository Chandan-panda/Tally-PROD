declare const process: { env: Record<string, string | undefined> }

export const config = {
  maxDuration: 60
}

const NVIDIA_URL = 'https://integrate.api.nvidia.com/v1/chat/completions'
const PRIMARY_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b'
const FALLBACK_MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b'

interface DigestPayload {
  mode?: 'analyze' | 'ask' | 'parse'
  deepThinking?: boolean
  question?: string
  history?: { role: 'user' | 'assistant'; content: string }[]
  digest?: Record<string, unknown>
  queryMatches?: Record<string, unknown> | null
  text?: string
  today?: string
  categories?: { name: string; kind: 'income' | 'expense' }[]
  accounts?: { name: string; type: string }[]
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    }
  })
}

async function verifySupabaseToken(
  request: Request
): Promise<{ ok: true; uid?: string } | { ok: false; status: number; message: string }> {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const supabaseAnonKey =
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY

  if (!supabaseUrl || !supabaseAnonKey) {
    return { ok: true }
  }

  const authHeader = request.headers.get('authorization') || ''
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
  if (!token) {
    return { ok: false, status: 401, message: 'Sign in to generate live AI insights.' }
  }

  try {
    const res = await fetch(`${supabaseUrl.replace(/\/$/, '')}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: supabaseAnonKey
      }
    })
    if (!res.ok) {
      return { ok: false, status: 401, message: 'Your session expired. Please sign in again.' }
    }
    const user = (await res.json()) as { id?: string }
    return { ok: true, uid: user.id }
  } catch {
    return { ok: false, status: 502, message: 'Could not verify authentication session.' }
  }
}

function stripThinkingAndFences(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
}

/** Closes unclosed strings/brackets on truncated JSON or salvages valid prefix objects. */
function repairTruncatedJson(candidate: string): Record<string, unknown> | null {
  // Remove trailing partial property/comma after last complete object or value
  let s = candidate.trim()
  const stack: ('{' | '[')[] = []
  let inString = false
  let escaped = false

  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{' || ch === '[') stack.push(ch)
    else if (ch === '}' || ch === ']') stack.pop()
  }

  if (inString) s += '"'
  // Trim incomplete trailing property or comma if cut off mid-key/value
  s = s.replace(/,\s*"[^"]*"\s*:\s*[^,}\]]*$/, '')
  s = s.replace(/,\s*$/, '')

  // Recompute remaining unclosed delimiters cleanly
  const openStack: ('{' | '[')[] = []
  inString = false
  escaped = false
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{' || ch === '[') openStack.push(ch)
    else if (ch === '}' || ch === ']') openStack.pop()
  }

  while (openStack.length > 0) {
    const top = openStack.pop()
    s += top === '{' ? '}' : ']'
  }

  try {
    const parsed = JSON.parse(s) as Record<string, unknown>
    if (parsed && typeof parsed === 'object') return parsed
  } catch {
    // Fallback: walk back to last `}` inside insights array and close root object
    const lastObjEnd = candidate.lastIndexOf('}')
    if (lastObjEnd > 0) {
      const slice = candidate.slice(0, lastObjEnd + 1)
      const tryClosed = slice + ']}'
      try {
        return JSON.parse(tryClosed) as Record<string, unknown>
      } catch {
        return null
      }
    }
  }
  return null
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const cleaned = stripThinkingAndFences(raw)
  try {
    return JSON.parse(cleaned) as Record<string, unknown>
  } catch {
    const first = cleaned.indexOf('{')
    const last = cleaned.lastIndexOf('}')
    if (first >= 0 && last > first) {
      try {
        return JSON.parse(cleaned.slice(first, last + 1)) as Record<string, unknown>
      } catch {
        // Fall through to truncation repair
      }
    }
    if (first >= 0) {
      const repaired = repairTruncatedJson(cleaned.slice(first))
      if (repaired) return repaired
    }
    throw new Error('AI returned malformed JSON — retrying usually resolves this.')
  }
}

function buildAnalyzeMessages(digest: Record<string, unknown>) {
  const system = [
    'You are Tally AI, a sharp personal finance analyst built into a personal expense tracker.',
    'You receive a pre-aggregated financial digest for a user-selected date range, including exact totals, trueConsumptionExpense vs investedThisPeriod, netWorthBreakdown, category breakdowns, frequentNotesByCategory, keywordClusters, monthlySeries, budget limits, recurring commitments, and tags.',
    'CRITICAL RULES:',
    '1. Analyze ONLY the numbers, categories, and notes present in the digest. Never invent transactions or numbers.',
    '2. INVESTMENT CATEGORIES ARE ASSETS, NOT EXPENSES: Any category with isInvestment=true (or summary.investedThisPeriod) represents wealth-building investments that add to netWorthBreakdown.totalNetWorth. NEVER criticize investment outflows as "overspending" or suggest cutting investments—highlight them positively as investments & net-worth growth, and evaluate spending using trueConsumptionExpense and effectiveSavingsAndInvestRatePct.',
    '3. ANALYZE BOTH CATEGORIES AND SPECIFIC NOTES: Look closely at frequentNotesByCategory, keywordClusters, and topMerchants. Explicitly call out recurring item/place notes by exact name (e.g., "Biryani", "Tukandor"), citing total count, total amount, and average per entry.',
    '4. Use the exact currency formatting / currency code provided in the digest.',
    '5. Keep text concise (under 35 words per field) and avoid unescaped quotes or markdown code fences so the JSON stays compact and valid.',
    'Return ONLY a single valid JSON object with this exact schema:',
    '{',
    '  "headline": "1 crisp sentence summarizing true spending, investments (if any), and savings rate",',
    '  "healthScore": { "score": 0-100 integer, "label": "2-3 word rating", "summary": "1 concise sentence explaining the score" },',
    '  "insights": [',
    '    {',
    '      "id": "short-slug",',
    '      "category": "spending" | "saving" | "trend" | "budget" | "anomaly" | "habit",',
    '      "tone": "pos" | "neg" | "neutral" | "warn",',
    '      "title": "6-10 word concrete finding",',
    '      "detail": "1-2 concise sentences citing exact categories, note counts, or investment totals",',
    '      "action": "1 specific, realistic next step with estimated impact"',
    '    }',
    '  ],',
    '  "watchouts": [',
    '    { "title": "short risk or leak title", "detail": "1-2 sentences citing data", "impact": "short e.g. ~₹4K/mo" }',
    '  ],',
    '  "forecast": "1-2 concise sentences projecting next period cashflow or recommending a target"',
    '}',
    'Provide 4 concise insights and 1 to 2 watchouts (empty array only if none).'
  ].join('\n')

  const user = `Analyze this personal finance digest for the selected date range and produce the JSON report:\n\n${JSON.stringify(digest)}`

  return [
    { role: 'system', content: system },
    { role: 'user', content: user }
  ]
}

function buildAskMessages(
  digest: Record<string, unknown>,
  question: string,
  history: { role: 'user' | 'assistant'; content: string }[],
  queryMatches?: Record<string, unknown> | null
) {
  const system = [
    'You are Tally AI, a sharp, accurate personal finance assistant.',
    'Answer the user’s question strictly using the provided financial digest and exact queryMatches search results for their selected date range.',
    'CRITICAL RULES:',
    '1. If queryMatches is provided, it was computed by scanning EVERY transaction in the selected date range whose note, category, account, or tags matched the user’s question (including substring & spelling variations like "biriyani"/"biryani"). ALWAYS treat queryMatches.totalMatchesCount, queryMatches.totalExpenseAmount, queryMatches.totalIncomeAmount, queryMatches.byNoteVariant, and queryMatches.byMonth as exact ground truth.',
    '2. Treat categories with isInvestment=true and summary.investedThisPeriod as wealth-building investments (part of netWorthBreakdown), NOT consumption expenses.',
    '3. Inspect frequentNotesByCategory, keywordClusters, and topMerchants when relevant. Cite exact counts, amounts, note variants, and dates.',
    '4. Format plainly and cleanly in short bullet points (avoid wide markdown tables or long unbroken URLs). Keep under 200 words unless detailed breakdown is requested.'
  ].join('\n')

  const contextPayload = queryMatches
    ? { digest, queryMatches }
    : { digest }

  const contextMsg = {
    role: 'user' as const,
    content: `Here is my financial data for the selected date filter:\n${JSON.stringify(contextPayload)}`
  }
  const ackMsg = {
    role: 'assistant' as const,
    content: 'Understood. I have your financial digest and full transaction search results and will answer accurately.'
  }

  const trimmedHistory = history.slice(-6).map(h => ({
    role: h.role,
    content: String(h.content || '').slice(0, 1200)
  }))

  return [
    { role: 'system', content: system },
    contextMsg,
    ackMsg,
    ...trimmedHistory,
    { role: 'user', content: question.slice(0, 800) }
  ]
}

function buildParseMessages(
  text: string,
  today: string,
  categories: { name: string; kind: 'income' | 'expense' }[],
  accounts: { name: string; type: string }[]
) {
  const system = [
    'You extract structured personal finance transaction fields from short spoken or typed natural-language input.',
    `Today's date is ${today}.`,
    `Available categories: ${JSON.stringify(categories)}.`,
    `Available accounts: ${JSON.stringify(accounts)}.`,
    'Rules:',
    '- Default type is "expense" unless clearly income (e.g. received, salary, refund) or transfer.',
    '- Default accountName is "Cash" (or the cash account from Available accounts) if no account is mentioned.',
    '- Pick the closest matching categoryName from Available categories (e.g. "food" -> "Dining out" if Dining out exists).',
    '- Extract a concise, clean note (e.g. "200 food biryani" -> amount 200, categoryName "Dining out", note "Biryani").',
    '- Return ONLY a single valid JSON object with keys: { "type": "expense"|"income"|"transfer", "amount": number|null, "categoryName": string|null, "accountName": string|null, "toAccountName": string|null, "date": "YYYY-MM-DD", "note": string }.'
  ].join('\n')

  return [
    { role: 'system', content: system },
    { role: 'user', content: text.slice(0, 400) }
  ]
}

async function callSingleModel(
  apiKey: string,
  model: string,
  messages: { role: string; content: string }[],
  deepThinking: boolean,
  maxTokens: number,
  timeoutMs: number
) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await fetch(NVIDIA_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: deepThinking ? 0.5 : 0.3,
        top_p: 0.9,
        max_tokens: maxTokens,
        chat_template_kwargs: {
          enable_thinking: deepThinking
        }
      }),
      signal: controller.signal
    })

    if (!response.ok) {
      const errText = await response.text().catch(() => '')
      throw new Error(`NVIDIA API error (${response.status}): ${errText.slice(0, 240)}`)
    }

    const data = (await response.json()) as {
      model?: string
      choices?: { finish_reason?: string; message?: { content?: string } }[]
    }

    const content = data.choices?.[0]?.message?.content
    if (!content) {
      throw new Error('NVIDIA API returned an empty response')
    }

    return {
      model: data.model || model,
      content,
      finishReason: data.choices?.[0]?.finish_reason || 'stop'
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      throw new Error(`Request to ${model} timed out.`)
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

async function callNvidia(
  apiKey: string,
  messages: { role: string; content: string }[],
  deepThinking: boolean,
  maxTokens: number
) {
  try {
    return await callSingleModel(
      apiKey,
      PRIMARY_MODEL,
      messages,
      deepThinking,
      maxTokens,
      deepThinking ? 40_000 : 30_000
    )
  } catch (primaryErr) {
    try {
      return await callSingleModel(
        apiKey,
        FALLBACK_MODEL,
        messages,
        false,
        maxTokens,
        22_000
      )
    } catch {
      throw primaryErr
    }
  }
}

export async function POST(request: Request): Promise<Response> {
  const apiKey = process.env.NVIDIA_API_KEY
  if (!apiKey) {
    return jsonResponse(
      { error: 'AI service is not configured. Add NVIDIA_API_KEY in Vercel environment variables.' },
      503
    )
  }

  const authCheck = await verifySupabaseToken(request)
  if (!authCheck.ok) {
    return jsonResponse({ error: authCheck.message }, authCheck.status)
  }

  let body: DigestPayload
  try {
    const text = await request.text()
    if (text.length > 220_000) {
      return jsonResponse({ error: 'Financial digest payload is too large.' }, 413)
    }
    body = JSON.parse(text) as DigestPayload
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400)
  }

  const mode = body.mode === 'ask' ? 'ask' : body.mode === 'parse' ? 'parse' : 'analyze'
  const deepThinking = Boolean(body.deepThinking)

  try {
    if (mode === 'parse') {
      const rawText = (body.text || '').trim()
      if (!rawText) {
        return jsonResponse({ error: 'Please provide text to parse.' }, 400)
      }
      const messages = buildParseMessages(
        rawText,
        body.today || new Date().toISOString().slice(0, 10),
        body.categories || [],
        body.accounts || []
      )
      const result = await callSingleModel(apiKey, FALLBACK_MODEL, messages, false, 300, 15_000)
      const parsed = extractJsonObject(result.content)
      return jsonResponse({ model: result.model, ...parsed })
    }

    if (!body || typeof body.digest !== 'object' || body.digest === null) {
      return jsonResponse({ error: 'Missing financial digest.' }, 400)
    }

    if (mode === 'ask') {
      const question = (body.question || '').trim()
      if (!question) {
        return jsonResponse({ error: 'Please enter a question.' }, 400)
      }
      const messages = buildAskMessages(body.digest, question, body.history || [], body.queryMatches)
      const result = await callNvidia(apiKey, messages, deepThinking, deepThinking ? 2200 : 1100)
      return jsonResponse({
        model: result.model,
        answer: stripThinkingAndFences(result.content),
        generatedAt: new Date().toISOString()
      })
    }

    const messages = buildAnalyzeMessages(body.digest)
    const tokenBudget = deepThinking ? 3800 : 2600
    const result = await callNvidia(apiKey, messages, deepThinking, tokenBudget)

    let parsed: Record<string, unknown>
    try {
      parsed = extractJsonObject(result.content)
    } catch {
      // Retry once with fallback fast model if primary output was unrecoverable
      const retry = await callSingleModel(apiKey, FALLBACK_MODEL, messages, false, 2600, 22_000)
      parsed = extractJsonObject(retry.content)
      return jsonResponse({
        model: retry.model,
        generatedAt: new Date().toISOString(),
        ...parsed
      })
    }

    return jsonResponse({
      model: result.model,
      generatedAt: new Date().toISOString(),
      ...parsed
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to generate AI insights.'
    return jsonResponse({ error: message }, 502)
  }
}
