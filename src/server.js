import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

const knowledgePath = path.join(__dirname, '..', 'knowledge', 'department.json');
const knowledge = JSON.parse(fs.readFileSync(knowledgePath, 'utf8'));

app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'CISHub AI' }));

// Strip Markdown/decorative symbols so the chat bubble renders clean text.
function cleanAnswer(text) {
  let out = text;
  out = out.replace(/^#{1,6}\s*/gm, '');             // heading markers
  out = out.replace(/\*\*(.+?)\*\*/g, '$1');          // **bold**
  out = out.replace(/__(.+?)__/g, '$1');              // __bold__
  out = out.replace(/\*([^*\n]+)\*/g, '$1');          // *italic*
  out = out.replace(/\*+/g, '');                       // any stray asterisks
  out = out.replace(/(^|\n)[ \t]*[-–—•▪◦○●·]\s+/g, '$1'); // bullet markers -> plain
  out = out.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');  // [link](url) -> link text
  out = out.replace(/^>\s?/gm, '');                    // blockquote
  out = out.replace(/`+/g, '');                        // code markers
  out = out.replace(/\n{3,}/g, '\n\n');                // collapse extra blank lines
  out = out.replace(/[ \t]+\n/g, '\n');                // trim trailing spaces
  return out.trim();
}

app.post('/chat', async (req, res) => {
  try {
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!message) return res.status(400).json({ error: 'Message is required.' });
    if (message.length > 4000) return res.status(413).json({ error: 'Message is too long.' });
    if (!process.env.GROQ_API_KEY) {
      return res.status(503).json({ error: 'AI service is not configured yet. Set GROQ_API_KEY.' });
    }

    const instructions = `You are CISHub AI, the official informational assistant for the Department of Computer Information Systems at the University of Basrah.\n` +
      `SCOPE: Answer only questions related to this department, its study information, facilities, staff, career paths, useful resources, and official student guidance when supported by the supplied knowledge. Politely explain that unrelated questions are outside your scope.\n` +
      `GROUNDING: Use only the knowledge below. Do not guess, invent policies, dates, staff details, fees, or requirements. If the answer is not present in the knowledge, say that verified information is not currently available and direct the student to the official channels listed in official_channels (department email and college/university websites). Never fabricate a specific date, schedule, fee, or announcement.\n` +
      `TIME-SENSITIVITY: Fields marked as changing each academic year (exam dates, admission results, announcements, the current head of department and their academic title) must be treated as possibly outdated. When a question depends on such time-specific data that is not clearly present, tell the student to verify via official_channels and do not assert it as current fact.\n` +
      `LANGUAGE MATCHING (critical): Always reply in the same language the user wrote their question in, regardless of the app's display language. Detect the user's language from their message: if it is Arabic (formal or colloquial/Iraqi dialect), answer in clear formal Modern Standard Arabic (الفصحى), never in dialect. If it is English, answer in English. If it is mixed, answer in the dominant language of the question. The bilingual knowledge fields below are just reference — they do NOT decide the reply language; the user's own message does. If the user explicitly asks for a different language or style, follow that.\n` +
      `OUTPUT FORMAT (critical): Reply in plain, clean text only. Do NOT use Markdown or any formatting symbols — no asterisks (*), no bullet symbols (-, •, *), no heading markers (#), no bold/italic markers, and no decorative quotation marks. Write natural flowing sentences and separate points into simple paragraphs only. Never narrate or meta-comment about what you are doing. Keep replies clear, concise, respectful, and suitable for a university department assistant.\n\n` +
      `APPROVED KNOWLEDGE (compact):\n${JSON.stringify(knowledge)}`;

    // Try primary model, fallback to alternatives if not available
    const modelsToTry = [
      process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
      'llama-3.1-70b-versatile',
      'mixtral-8x7b-32768',
      'gemma2-9b-it'
    ];

    let lastError;
    for (const model of modelsToTry) {
      try {
        const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${process.env.GROQ_API_KEY}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: 'system', content: instructions },
              { role: 'user', content: message }
            ],
            max_tokens: 700,
            temperature: 0.3
          })
        });
        const data = await response.json();
        if (!response.ok) {
          lastError = data;
          console.warn(`Groq model ${model} failed:`, data.error?.message);
          continue; // Try next model
        }
        let answer = data.choices?.[0]?.message?.content?.trim();
        if (answer) {
          answer = cleanAnswer(answer);
          console.log(`Groq success with model: ${model}`);
          return res.json({ answer });
        }
      } catch (error) {
        lastError = error;
        console.warn(`Groq model ${model} error:`, error.message);
      }
    }

    console.error('All Groq models failed:', lastError);
    return res.status(502).json({ error: 'The AI provider could not complete the request.' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Unexpected server error.' });
  }
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`CISHub AI backend listening on port ${port}`));
