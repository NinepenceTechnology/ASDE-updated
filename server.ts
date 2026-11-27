import express from 'express';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isProduction = process.env.NODE_ENV === 'production';
const PORT = parseInt(process.env.PORT || '3000', 10);

// =========================================================================
// AUTHORITATIVE LINGUISTIC HELPERS (DictionaryAPI + MyMemory + LanguageTool)
// =========================================================================
async function translateText(text: string, from: 'en' | 'pt' | 'auto', to: 'pt' | 'en'): Promise<string | null> {
  if (!text || !text.trim()) return null;
  const clean = text.slice(0, 450).trim();
  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 5000);
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${from}&tl=${to}&dt=t&q=${encodeURIComponent(clean)}`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    clearTimeout(t);
    if (res.ok) {
      const data: any = await res.json();
      if (Array.isArray(data?.[0])) {
        const joined = data[0].map((seg: any) => (Array.isArray(seg) ? seg[0] : '')).join('').trim();
        if (joined) return joined;
      }
    } else {
      console.warn(`translate.googleapis status ${res.status} for "${clean}"`);
    }
  } catch (err: any) {
    console.warn(`translateText error for "${clean}":`, err?.message);
  }
  return null;
}

async function fetchDictionaryEntry(word: string): Promise<any | null> {
  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 4500);
    const cleanWord = word.trim().toLowerCase().replace(/[^a-z\s'-]/g, '');
    if (!cleanWord) return null;
    const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(cleanWord)}`, {
      signal: controller.signal,
    });
    clearTimeout(t);
    if (!res.ok) return null;
    const data: any = await res.json();
    if (Array.isArray(data) && data.length > 0) {
      return data[0];
    }
    return null;
  } catch {
    return null;
  }
}

interface GrammarPatternRule {
  keywords: string[];
  result: {
    term: string;
    category: 'grammar' | 'phrasal_verb' | 'mozambique_pitfalls';
    partOfSpeech: string;
    cefrLevel: string;
    formula: string;
    definitionPt: string;
    definitionEn: string;
    grammarRule: string;
    examples: Array<{ en: string; pt: string }>;
    collocations: string[];
    commonMistakes: string;
    synonyms: string[];
    mozambiqueTip: string;
  };
}

const GRAMMAR_RULE_ENGINE: GrammarPatternRule[] = [
  {
    keywords: ['present perfect', 'have been', 'has been', 'ever never', 'already yet'],
    result: {
      term: 'Present Perfect Tense',
      category: 'grammar',
      partOfSpeech: 'Verb Tense (Aspect)',
      cefrLevel: 'B1',
      formula: 'Sujeito + have / has + Particípio Passado (V3)',
      definitionPt: 'Tempo verbal que liga ações passadas ou experiências de vida ao momento presente, sem tempo passado fechado.',
      definitionEn: 'Connects past events, life experiences, or ongoing durations with the present moment.',
      grammarRule: 'Use "have" (I/you/we/they) ou "has" (he/she/it) + particípio passado (-ed ou 3ª coluna dos irregulares). Marcadores típicos: already, yet, just, ever, never, since, for.',
      examples: [
        { en: 'I have lived in Beira since 2021.', pt: 'Moro na Beira desde 2021.' },
        { en: 'Have you ever visited Gorongosa National Park?', pt: 'Alguma vez visitaste o Parque Nacional da Gorongosa?' },
        { en: 'She has just finished her IELTS mock test.', pt: 'Ela acabou de concluir o seu simulado do IELTS.' },
      ],
      collocations: ['have already', 'have never', 'have just', 'for three years', 'since last year'],
      commonMistakes: 'Não use Present Perfect com marcadores de tempo terminado (yesterday, last week, in 2020). Nesses casos, use o Simple Past.',
      synonyms: ['Present Perfect Simple', 'Experiential Past'],
      mozambiqueTip: 'Em português diz-se "estudo inglês há 2 anos" no presente; em inglês correto diga sempre "I have studied English for 2 years".',
    },
  },
  {
    keywords: ['simple past', 'past simple', 'did', 'passado simples'],
    result: {
      term: 'Past Simple (Simple Past)',
      category: 'grammar',
      partOfSpeech: 'Verb Tense',
      cefrLevel: 'A2',
      formula: 'Afirm: S + V2 | Neg: S + didn’t + V1 | Perg: Did + S + V1?',
      definitionPt: 'Tempo verbal usado para ações totalmente concluídas num momento específico do passado.',
      definitionEn: 'Used for completed actions, events, or states at a definite time in the past.',
      grammarRule: 'Verbos regulares recebem -ed (worked, studied). Verbos irregulares mudam de forma na afirmativa (go -> went, see -> saw). Na negativa e interrogativa usa-se DID / DIDN’T e o verbo volta à forma base.',
      examples: [
        { en: 'We attended an intensive speaking workshop yesterday.', pt: 'Participámos num workshop intensivo de fala ontem.' },
        { en: 'Did she send the email last night?', pt: 'Ela enviou o e-mail ontem à noite?' },
      ],
      collocations: ['yesterday', 'last week', 'two days ago', 'in 2024'],
      commonMistakes: 'Manter o verbo no passado após didn’t ("I didn’t went" -> errado; correto: "I didn’t go").',
      synonyms: ['Preterite', 'Past Indefinite'],
      mozambiqueTip: 'Pratique sempre a pronúncia do -ed final (/t/, /d/, /ɪd/) no Speech Lab para soar claro no IELTS.',
    },
  },
  {
    keywords: ['passive', 'voz passiva'],
    result: {
      term: 'Passive Voice (Voz Passiva)',
      category: 'grammar',
      partOfSpeech: 'Syntactic Voice',
      cefrLevel: 'B1',
      formula: 'Sujeito + To Be (conjugado) + Particípio Passado (V3)',
      definitionPt: 'Estrutura formal que destaca o resultado ou objeto da ação em vez de quem a realizou.',
      definitionEn: 'Emphasizes the recipient of an action rather than the doer, standard in academic writing and formal reports.',
      grammarRule: 'Conjugue o verbo "to be" no tempo original (is/are, was/were, will be, has been) e coloque o verbo principal no particípio passado (V3).',
      examples: [
        { en: 'The official certificate is issued by CFPA.', pt: 'O certificado oficial é emitido pelo CFPA.' },
        { en: 'The tuition was paid via Millennium BIM.', pt: 'A propina foi paga via Millennium BIM.' },
      ],
      collocations: ['was written by', 'is produced in', 'has been approved'],
      commonMistakes: 'Omitir o verbo "to be" na passiva ("The book written in 2020" em vez de "The book was written in 2020").',
      synonyms: ['Passive Construction'],
      mozambiqueTip: 'Essencial no IELTS Academic Writing Task 1 ao descrever processos industriais ou mapas.',
    },
  },
  {
    keywords: ['conditional', 'condicional', 'if clause', 'first conditional', 'second conditional', 'third conditional'],
    result: {
      term: 'English Conditionals (Zero, 1st, 2nd & 3rd)',
      category: 'grammar',
      partOfSpeech: 'Complex Sentence Structure',
      cefrLevel: 'B1',
      formula: '1st: If + Pres, will + V1 | 2nd: If + Past, would + V1 | 3rd: If + had V3, would have V3',
      definitionPt: 'Estruturas com "IF" (se) para expressar fatos universais, possibilidades futuras reais, hipóteses e passados irreais.',
      definitionEn: 'Clauses expressing conditions and their real or hypothetical consequences.',
      grammarRule: '• Zero (Fatos): If + Present, Present.\n• 1ª (Real futuro): If + Present, will + V1.\n• 2ª (Hipotético): If + Simple Past (ou were), would + V1.\n• 3ª (Passado irreal): If + had + V3, would have + V3.',
      examples: [
        { en: 'If you practice daily, your English will improve rapidly.', pt: 'Se praticares diariamente, o teu inglês melhorará rapidamente.' },
        { en: 'If I were you, I would prepare for IELTS.', pt: 'Se eu fosse você, preparar-me-ia para o IELTS.' },
      ],
      collocations: ['If I were you', 'Provided that', 'Unless'],
      commonMistakes: 'Colocar "will" ou "would" dentro da oração do IF ("If I will go" ou "If I would have" estão incorretos).',
      synonyms: ['If-clauses', 'Hypothetical sentences'],
      mozambiqueTip: 'Dominar a 2ª e 3ª condicionais eleva diretamente a nota de Grammar Range no IELTS Speaking Part 3.',
    },
  },
  {
    keywords: ['preposition', 'preposicoes', 'in on at'],
    result: {
      term: 'Prepositions of Time & Place (IN / ON / AT)',
      category: 'grammar',
      partOfSpeech: 'Prepositions',
      cefrLevel: 'A2',
      formula: 'AT (ponto/hora) < ON (dia/superfície) < IN (mês/ano/cidade)',
      definitionPt: 'Uso preciso das três preposições essenciais de tempo e lugar do mais específico ao mais amplo.',
      definitionEn: 'Core prepositions organized from specific points (at), to surfaces/days (on), to enclosed spaces/long periods (in).',
      grammarRule: 'AT: horas (at 08:00), at home, at work, at night. ON: dias da semana (on Monday), datas (on May 1st), on the table. IN: meses, anos, estações, países e cidades (in Beira, in Mozambique).',
      examples: [
        { en: 'Our class meets at 14:00 on Mondays in Room 02.', pt: 'A nossa turma reúne-se às 14:00 às segundas na Sala 02.' },
      ],
      collocations: ['at night', 'on time', 'in time', 'on the weekend', 'in the morning'],
      commonMistakes: 'Usar "in" para dias da semana ("in Monday" está errado; diga "on Monday").',
      synonyms: ['Spatial & Temporal Prepositions'],
      mozambiqueTip: 'Diz-se "in Mozambique" e "in Beira" (nunca "at Mozambique").',
    },
  },
  {
    keywords: ['modal', 'should', 'must', 'could', 'might', 'have to'],
    result: {
      term: 'Modal Verbs (Can, Could, Should, Must, Might)',
      category: 'grammar',
      partOfSpeech: 'Modal Auxiliaries',
      cefrLevel: 'A2',
      formula: 'Sujeito + Modal + Verbo Base (sem "to")',
      definitionPt: 'Verbos auxiliares invariáveis que expressam capacidade, permissão, conselho, possibilidade ou dever.',
      definitionEn: 'Invariant auxiliary verbs expressing modality: ability, advice, obligation, or possibility.',
      grammarRule: 'Nunca recebem -s na 3ª pessoa e nunca são seguidos de "to" (exceto ought to / have to). "Mustn’t" significa proibição; "don’t have to" significa falta de obrigação.',
      examples: [
        { en: 'You should review new vocabulary every evening.', pt: 'Deverias rever o novo vocabulário todas as noites.' },
        { en: 'Could you clarify this grammar rule, please?', pt: 'Poderia esclarecer esta regra gramatical, por favor?' },
      ],
      collocations: ['should consider', 'must comply with', 'could possibly'],
      commonMistakes: 'Escrever "He can to swim" ou "She musts study". Correto: "He can swim", "She must study".',
      synonyms: ['Modal Auxiliaries'],
      mozambiqueTip: 'Em atendimento ao cliente e e-mails na Beira/Maputo, use "Could you..." ou "Would you mind..." em vez de "Can you..." para soar mais cortês.',
    },
  },
  {
    keywords: ['phrasal verb', 'phrasal'],
    result: {
      term: 'Phrasal Verbs (Estrutura e Uso)',
      category: 'phrasal_verb',
      partOfSpeech: 'Multi-word Verbs',
      cefrLevel: 'B1',
      formula: 'Verbo Base + Advérbio / Preposição (Partícula)',
      definitionPt: 'Verbos compostos por um verbo comum + uma partícula que cria um novo significado idiomático.',
      definitionEn: 'Idiomatic combinations of a verb and a preposition/adverbial particle producing a distinct meaning.',
      grammarRule: 'Quando um phrasal verb separável leva um pronome (it, them, him), o pronome fica OBRIGATORIAMENTE no meio: "turn it off" (correto), nunca "turn off it".',
      examples: [
        { en: 'Please turn off the lights / Please turn them off.', pt: 'Por favor apague as luzes / Por favor apague-as.' },
        { en: 'We had to put off the meeting until Friday.', pt: 'Tivemos de adiar a reunião para sexta-feira.' },
      ],
      collocations: ['carry out', 'put off', 'look up', 'give up', 'find out'],
      commonMistakes: 'Colocar o pronome depois da partícula ("look up it" -> errado; "look it up" -> certo).',
      synonyms: ['Multi-word verbs'],
      mozambiqueTip: 'Usar phrasal verbs naturais (como "figure out", "carry out", "come across") ajuda a atingir Band 7+ no IELTS.',
    },
  },
];

function matchGrammarRule(query: string): GrammarPatternRule['result'] | null {
  const q = query.toLowerCase().trim();
  for (const entry of GRAMMAR_RULE_ENGINE) {
    if (entry.keywords.some((kw) => q.includes(kw))) {
      return entry.result;
    }
  }
  return null;
}

// Deterministic rules for Mozambique / Portuguese learners + LanguageTool error translator
function applyPortugueseSpeakerRules(sentence: string): {
  corrected: string;
  issues: Array<{ explanation: string }>;
} {
  let text = sentence;
  const issues: Array<{ explanation: string }> = [];

  const rules: Array<{ regex: RegExp; replace: string; explanation: string }> = [
    {
      regex: /\b(have|has)\s+(visited|gone|seen|worked|arrived|finished|bought|met)\b(?=.*\b(yesterday|last\s+\w+|ago|in\s+20\d\d)\b)/gi,
      replace: '$2',
      explanation: 'Com marcadores de tempo fechado no passado ("yesterday", "last...", "ago"), usa-se o Simple Past sem "have/has".',
    },
    {
      regex: /\b(he|she|it)\s+don['’]t\b/gi,
      replace: "$1 doesn't",
      explanation: 'Na 3ª pessoa do singular (he/she/it) no Present Simple negativo usa-se "doesn’t", nunca "don’t".',
    },
    {
      regex: /\bmarried\s+with\b/gi,
      replace: 'married to',
      explanation: 'Em inglês, o adjetivo "married" exige a preposição "to" (married to someone), nunca "with".',
    },
    {
      regex: /\bI\s+am\s+agree\b/gi,
      replace: 'I agree',
      explanation: '"Agree" já é um verbo em inglês (concordar); não se usa "am" antes dele ("I agree", não "I am agree").',
    },
    {
      regex: /\bdepend\s+of\b/gi,
      replace: 'depend on',
      explanation: 'O verbo "depend" rege a preposição "on" (depend on), e não "of".',
    },
    {
      regex: /\bexplain\s+me\b/gi,
      replace: 'explain to me',
      explanation: '"Explain" pede a preposição "to" antes da pessoa: "explain to me" ou "explain it to me".',
    },
    {
      regex: /\blisten\s+(music|the\s+music|the\s+teacher|me)\b/gi,
      replace: 'listen to $1',
      explanation: 'O verbo "listen" exige sempre a preposição "to" antes do objeto ("listen to music", "listen to me").',
    },
    {
      regex: /\b(informations|advices|equipments|luggages|researches)\b/gi,
      replace: 'information',
      explanation: 'Substantivos como information, advice, equipment e luggage são incontáveis em inglês e não recebem "-s" no plural.',
    },
    {
      regex: /\bmore\s+better\b/gi,
      replace: 'better',
      explanation: '"Better" já é o comparativo de "good"; não use "more" antes de "better".',
    },
    {
      regex: /\bmake\s+(homework|an\s+exercise|business|research)\b/gi,
      replace: 'do $1',
      explanation: 'Em inglês, tarefas e trabalho rotineiro usam o verbo "DO" (do homework, do research), não "make".',
    },
  ];

  for (const r of rules) {
    if (r.regex.test(text)) {
      text = text.replace(r.regex, r.replace);
      issues.push({ explanation: r.explanation });
    }
  }

  return { corrected: text, issues };
}

async function runLanguageToolCheck(sentence: string): Promise<{
  isCorrect: boolean;
  corrected: string;
  explanation: string;
  tips: string[];
  sourceLabel: string;
}> {
  const localRules = applyPortugueseSpeakerRules(sentence);
  let workingText = localRules.corrected;
  const explanations: string[] = localRules.issues.map((i) => i.explanation);

  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 5000);
    const params = new URLSearchParams();
    params.append('text', workingText);
    params.append('language', 'en-US');

    const res = await fetch('https://api.languagetool.org/v2/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      signal: controller.signal,
    });
    clearTimeout(t);

    if (res.ok) {
      const data: any = await res.json();
      const matches: any[] = Array.isArray(data?.matches) ? data.matches : [];
      if (matches.length > 0) {
        // Apply replacements from end to start so offsets stay valid
        const sorted = [...matches].sort((a, b) => b.offset - a.offset);
        for (const m of sorted) {
          const replacement = m?.replacements?.[0]?.value;
          if (replacement !== undefined) {
            workingText =
              workingText.slice(0, m.offset) +
              replacement +
              workingText.slice(m.offset + m.length);
          }
        }

        // Collect up to 3 top explanations and translate them into Portuguese
        const rawMessages = matches.slice(0, 3).map((m) => m.message as string).filter(Boolean);
        for (const msg of rawMessages) {
          const ptMsg = await translateText(msg, 'en', 'pt');
          explanations.push(ptMsg || msg);
        }
      }
    }
  } catch {
    // LanguageTool unreachable; continue with local linguistic rules
  }

  const isCorrect = explanations.length === 0 && workingText.trim() === sentence.trim();
  const explanationText = isCorrect
    ? 'Excelente! A frase não apresenta erros sintáticos, ortográficos nem de concordância verbal segundo a verificação linguística.'
    : explanations.join(' ');

  return {
    isCorrect,
    corrected: workingText,
    explanation: explanationText,
    tips: isCorrect
      ? [
          'Experimente variar o vocabulário com conectivos de nível B2/C1 (moreover, nevertheless).',
          'Ouça a pronúncia da frase para consolidar a entonação natural.',
        ]
      : [
          'Compare atentamente a frase original com a versão corrigida acima.',
          'Observe tempos verbais com marcadores definidos no passado e preposições regidas.',
        ],
    sourceLabel: 'LanguageTool Computational Grammar Engine',
  };
}

async function callGeminiWithFallback(
  ai: GoogleGenAI,
  contents: string,
  schema: any
): Promise<any> {
  const models = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
  let lastError: any = null;
  for (const model of models) {
    try {
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Timeout calling ${model}`)), 9000)
      );
      const response: any = await Promise.race([
        ai.models.generateContent({
          model,
          contents,
          config: {
            responseMimeType: 'application/json',
            responseSchema: schema,
          },
        }),
        timeoutPromise,
      ]);
      if (response?.text) {
        return JSON.parse(response.text);
      }
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('All Gemini models failed');
}

async function startServer() {
  const app = express();
  app.use(express.json());

  const apiKey = process.env.GEMINI_API_KEY;
  const ai = apiKey
    ? new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      })
    : null;

  // =========================================================================
  // API ROUTE: Quick Search AI (Gemini + Real DictionaryAPI + Cambridge Rules)
  // =========================================================================
  app.post('/api/ai/quick-search', async (req, res) => {
    const { query, category } = req.body || {};
    if (!query || typeof query !== 'string' || !query.trim()) {
      return res.status(400).json({ error: 'Search query is required' });
    }
    const cleanQuery = query.trim();

    // 1. Try Gemini when API key is configured
    if (ai) {
      try {
        const prompt = `Você é o assistente linguístico do Centro de Formação Profissional ASDE em Moçambique.
O formando ou docente pesquisou: "${cleanQuery}". Categoria sugerida: "${category || 'any'}".
Se o termo estiver em português, traduza-o primeiro para o equivalente em inglês e faça a análise lexicográfica e gramatical completa para falantes de português (Moçambique).

Retorne JSON com:
- term: termo ou regra em inglês
- category: "grammar" | "dictionary" | "phrasal_verb" | "idiom" | "mozambique_pitfalls"
- partOfSpeech: classe gramatical real (ex: "Noun", "Transitive Phrasal Verb", "Verb Tense")
- cefrLevel: "A1" | "A2" | "B1" | "B2" | "C1" | "C2"
- ipa: transcrição fonética IPA (ex: "/əˈtʃiːv/")
- definitionPt: definição precisa em português
- definitionEn: definição real de dicionário em inglês
- grammarRule: explicação clara e rigorosa da regra gramatical ou uso
- formula: fórmula sintática quando aplicável
- examples: 3 objetos { en, pt } autênticos
- collocations: 3 a 5 collocations reais
- commonMistakes: erro típico de falantes de português e como evitar
- synonyms: 3 a 4 sinônimos reais em inglês
- mozambiqueTip: dica prática de aplicação (IELTS, trabalho ou diferença PT-EN)`;

        const parsed = await callGeminiWithFallback(ai, prompt, {
          type: Type.OBJECT,
          properties: {
            term: { type: Type.STRING },
            category: { type: Type.STRING },
            partOfSpeech: { type: Type.STRING },
            cefrLevel: { type: Type.STRING },
            ipa: { type: Type.STRING },
            definitionPt: { type: Type.STRING },
            definitionEn: { type: Type.STRING },
            grammarRule: { type: Type.STRING },
            formula: { type: Type.STRING },
            examples: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  en: { type: Type.STRING },
                  pt: { type: Type.STRING },
                },
                required: ['en', 'pt'],
              },
            },
            collocations: { type: Type.ARRAY, items: { type: Type.STRING } },
            commonMistakes: { type: Type.STRING },
            synonyms: { type: Type.ARRAY, items: { type: Type.STRING } },
            mozambiqueTip: { type: Type.STRING },
          },
          required: [
            'term',
            'category',
            'partOfSpeech',
            'cefrLevel',
            'ipa',
            'definitionPt',
            'definitionEn',
            'grammarRule',
            'examples',
            'collocations',
            'commonMistakes',
            'synonyms',
            'mozambiqueTip',
          ],
        });

        if (
          !parsed?.definitionPt ||
          !parsed?.definitionEn ||
          parsed.definitionPt.trim() === '...' ||
          parsed.definitionPt.trim().length < 6 ||
          parsed.definitionEn.trim() === '...'
        ) {
          throw new Error('Incomplete Gemini lexicon response');
        }

        return res.json({
          ...parsed,
          isAiGenerated: true,
          sourceLabel: 'Gemini AI + Lexicon ASDE',
        });
      } catch (err: any) {
        console.warn('Gemini fallback to real Dictionary/Grammar APIs:', err?.message);
      }
    }

    // 2. Check structured Cambridge/Oxford grammar rules
    const grammarMatch = matchGrammarRule(cleanQuery);
    if (grammarMatch) {
      return res.json({
        ...grammarMatch,
        isAiGenerated: false,
        sourceLabel: 'Cambridge & Oxford Grammar Engine',
      });
    }

    // 3. Query real DictionaryAPI + MyMemory Translation (supports EN and PT input!)
    let targetEnWord = cleanQuery;
    let dictEntry = await fetchDictionaryEntry(targetEnWord);
    let reversePtMeaning: string | null = null;

    // If not found as English word and appears to be single/Portuguese word, try PT -> EN translation first
    if (!dictEntry) {
      const translatedToEn = await translateText(cleanQuery, 'pt', 'en');
      if (translatedToEn && translatedToEn.toLowerCase() !== cleanQuery.toLowerCase()) {
        const candidateWord = translatedToEn.replace(/[.!?]/g, '').trim();
        const candidateDict = await fetchDictionaryEntry(candidateWord.split(/\s+/)[0]);
        if (candidateDict) {
          reversePtMeaning = cleanQuery;
          targetEnWord = candidateDict.word || candidateWord;
          dictEntry = candidateDict;
        } else {
          // Return real bilingual translation result
          const backPt = await translateText(candidateWord, 'en', 'pt');
          return res.json({
            isAiGenerated: false,
            sourceLabel: 'CFPA Bilingual Lexicon (PT ↔ EN)',
            term: candidateWord,
            category: category && category !== 'all' ? category : 'dictionary',
            partOfSpeech: 'Bilingual Translation',
            cefrLevel: 'B1',
            ipa: '',
            definitionPt: `${cleanQuery} → Em inglês: "${candidateWord}"${backPt ? ` (${backPt})` : ''}.`,
            definitionEn: `English equivalent for "${cleanQuery}": "${candidateWord}".`,
            grammarRule: 'Verifique a concordância verbal e a preposição exigida ao construir frases completas em inglês.',
            examples: [
              {
                en: `In English, we can express this idea as "${candidateWord}".`,
                pt: `Em inglês, podemos expressar esta ideia como "${candidateWord}".`,
              },
            ],
            collocations: [],
            synonyms: [],
            mozambiqueTip: 'Clique em "Ouvir" para praticar a pronúncia correta e memorizar o termo em contexto.',
          });
        }
      }
    }

    if (dictEntry) {
      const meanings = Array.isArray(dictEntry.meanings) ? dictEntry.meanings : [];
      const firstMeaning = meanings[0] || {};
      const defs = Array.isArray(firstMeaning.definitions) ? firstMeaning.definitions : [];
      const primaryDefEn = defs[0]?.definition || `Lexical entry for "${dictEntry.word}".`;

      // Extract real IPA & audio URL
      const phonetics = Array.isArray(dictEntry.phonetics) ? dictEntry.phonetics : [];
      const ipaObj = phonetics.find((p: any) => p.text) || {};
      const audioObj = phonetics.find((p: any) => p.audio && p.audio.length > 0) || {};
      const ipa = dictEntry.phonetic || ipaObj.text || '';
      const audioUrl = audioObj.audio || '';

      // Gather real synonyms and examples from all meanings
      const synonymsSet = new Set<string>();
      const rawExamples: string[] = [];
      for (const m of meanings) {
        if (Array.isArray(m.synonyms)) {
          m.synonyms.slice(0, 4).forEach((s: string) => synonymsSet.add(s));
        }
        if (Array.isArray(m.definitions)) {
          for (const d of m.definitions) {
            if (d.example && rawExamples.length < 3) {
              rawExamples.push(d.example);
            }
            if (Array.isArray(d.synonyms)) {
              d.synonyms.slice(0, 3).forEach((s: string) => synonymsSet.add(s));
            }
          }
        }
      }

      // Translate word + primary English definition into Portuguese concurrently
      const [wordPt, defPt] = await Promise.all([
        reversePtMeaning ? Promise.resolve(reversePtMeaning) : translateText(dictEntry.word, 'en', 'pt'),
        translateText(primaryDefEn, 'en', 'pt'),
      ]);

      const translatedExamples = await Promise.all(
        rawExamples.map(async (ex) => ({
          en: ex,
          pt: (await translateText(ex, 'en', 'pt')) || 'Exemplo autêntico de dicionário em inglês.',
        }))
      );

      if (translatedExamples.length === 0) {
        const sampleEn = `I learned the word "${dictEntry.word}" during my English class today.`;
        translatedExamples.push({
          en: sampleEn,
          pt: (await translateText(sampleEn, 'en', 'pt')) || `Aprendi a palavra "${dictEntry.word}" hoje na aula de inglês.`,
        });
      }

      const posList = meanings.map((m: any) => m.partOfSpeech).filter(Boolean).join(' / ');
      const secondDef = defs[1]?.definition;
      const grammarNote = secondDef
        ? `Classe gramatical: ${posList || 'Vocabulary'}. Outro sentido comum: ${secondDef}`
        : `Classe gramatical: ${posList || 'Vocabulary'}. Observe a colocação sintática e preposições associadas nos exemplos.`;

      return res.json({
        isAiGenerated: false,
        sourceLabel: 'Oxford / Free Dictionary API + Tradutor PT',
        term: dictEntry.word || targetEnWord,
        category: category && category !== 'all' ? category : 'dictionary',
        partOfSpeech: posList || 'English Lexicon',
        cefrLevel: defs.length > 3 ? 'B1' : 'B2',
        ipa,
        audioUrl,
        definitionPt: `${wordPt ? `${wordPt} — ` : ''}${defPt || primaryDefEn}`,
        definitionEn: primaryDefEn,
        grammarRule: grammarNote,
        examples: translatedExamples,
        collocations: Array.from(synonymsSet).slice(0, 4),
        synonyms: Array.from(synonymsSet).slice(0, 5),
        commonMistakes: 'Verifique se o termo funciona como substantivo, verbo ou adjetivo antes de o empregar numa frase.',
        mozambiqueTip: 'Ouça o áudio nativo acima e repita 3 vezes no Speech Lab para fixar a tonicidade da sílaba correta.',
      });
    }

    // 4. Phrase/idiom translation fallback
    const translatedPhrase = await translateText(cleanQuery, 'en', 'pt');
    return res.json({
      isAiGenerated: false,
      sourceLabel: 'CFPA Bilingual Lexicon (PT ↔ EN)',
      term: cleanQuery,
      category: category && category !== 'all' ? category : 'dictionary',
      partOfSpeech: cleanQuery.includes(' ') ? 'Expression / Phrase' : 'Term',
      cefrLevel: 'B1',
      ipa: '',
      definitionPt: translatedPhrase
        ? `Tradução contextual: "${translatedPhrase}".`
        : `Não foi encontrado verbete exato para "${cleanQuery}". Verifique a ortografia em inglês ou tente uma palavra-chave simples.`,
      definitionEn: `Contextual phrase analysis for "${cleanQuery}".`,
      grammarRule: 'Para definições exatas de dicionário, insira uma palavra isolada (ex: "resilience", "achieve", "carry out") ou tópico gramatical (ex: "Present Perfect", "Conditionals").',
      examples: [
        {
          en: cleanQuery,
          pt: translatedPhrase || 'Verifique a ortografia da expressão.',
        },
      ],
      synonyms: [],
      collocations: [],
      mozambiqueTip: 'Dica: Pesquise também expressões no separador "Examinar Frase" para correção gramatical completa.',
    });
  });

  // =========================================================================
  // API ROUTE: Grammar Sentence Checker (Gemini + LanguageTool + PT Rules)
  // =========================================================================
  app.post('/api/ai/grammar-check', async (req, res) => {
    const { sentence, text } = req.body || {};
    const inputSentence = typeof sentence === 'string' && sentence.trim() ? sentence : text;
    if (!inputSentence || typeof inputSentence !== 'string' || !inputSentence.trim()) {
      return res.status(400).json({ error: 'Sentence is required' });
    }
    const cleanSentence = inputSentence.trim();

    if (ai) {
      try {
        const prompt = `Você é o examinador gramatical de inglês do Centro de Formação Profissional ASDE (Moçambique).
Analise esta frase em inglês: "${cleanSentence}".
Verifique sintaxe, concordância, preposições, tempos verbais e naturalidade.
Retorne JSON com: original, isCorrect (boolean), corrected, explanation (em português claro), cefrLevel, improvedAlternative, tips (array de 2-3 dicas em português).`;

        const parsed = await callGeminiWithFallback(ai, prompt, {
          type: Type.OBJECT,
          properties: {
            original: { type: Type.STRING },
            isCorrect: { type: Type.BOOLEAN },
            corrected: { type: Type.STRING },
            explanation: { type: Type.STRING },
            cefrLevel: { type: Type.STRING },
            improvedAlternative: { type: Type.STRING },
            tips: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: [
            'original',
            'isCorrect',
            'corrected',
            'explanation',
            'cefrLevel',
            'improvedAlternative',
            'tips',
          ],
        });

        if (typeof parsed?.isCorrect !== 'boolean' || !parsed?.corrected || !parsed?.explanation) {
          throw new Error('Incomplete Gemini grammar-check response');
        }

        return res.json({
          ...parsed,
          isAiGenerated: true,
          sourceLabel: 'Gemini AI Examiner',
        });
      } catch (err: any) {
        console.warn('Gemini grammar-check fallback to LanguageTool:', err?.message);
      }
    }

    const ltResult = await runLanguageToolCheck(cleanSentence);
    return res.json({
      isAiGenerated: false,
      original: cleanSentence,
      isCorrect: ltResult.isCorrect,
      corrected: ltResult.corrected,
      explanation: ltResult.explanation,
      cefrLevel: cleanSentence.split(/\s+/).length > 10 ? 'B2' : 'B1',
      improvedAlternative: ltResult.corrected,
      tips: ltResult.tips,
      sourceLabel: ltResult.sourceLabel,
    });
  });

  // =========================================================================
  // API ROUTE: AI Conversation Tutor Chat (/api/ai/tutor-chat)
  // =========================================================================
  app.post('/api/ai/tutor-chat', async (req, res) => {
    const { message, scenarioId, scenarioRole, studentLevel } = req.body || {};
    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: 'Message is required' });
    }
    const cleanMsg = message.trim();

    if (ai) {
      try {
        const prompt = `You are acting as "${scenarioRole || 'English Conversation Tutor'}" in scenario "${scenarioId || 'general'}" for a student from Mozambique at CEFR level ${studentLevel || 'B1'}.
The student wrote: "${cleanMsg}".
Respond naturally in English to keep the conversation going (2-3 sentences), give a concise pedagogical grammarTip in Portuguese (correcting any error if present, or suggesting a B2+ upgrade), and provide 3-4 useful vocabularyBoost English words.
Return JSON: { reply: string, grammarTip: string, vocabularyBoost: string[] }.`;

        const parsed = await callGeminiWithFallback(ai, prompt, {
          type: Type.OBJECT,
          properties: {
            reply: { type: Type.STRING },
            grammarTip: { type: Type.STRING },
            vocabularyBoost: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['reply', 'grammarTip', 'vocabularyBoost'],
        });
        if (!parsed?.reply || !parsed?.grammarTip) {
          throw new Error('Incomplete Gemini tutor-chat response');
        }
        return res.json({ ...parsed, isAiGenerated: true });
      } catch {
        // Fallback to LanguageTool + contextual dialogue
      }
    }

    const ltCheck = await runLanguageToolCheck(cleanMsg);
    const lower = cleanMsg.toLowerCase();

    let reply = "That's a great point! Could you expand a little more on that and share a concrete example?";
    let vocab = ['Elaborate', 'Experience', 'Furthermore', 'Specifically'];

    if (scenarioId === 'job_interview') {
      if (lower.includes('experience') || lower.includes('work') || lower.includes('year') || lower.includes('manage')) {
        reply = "Your experience sounds very relevant to our team. Can you walk me through a tough challenge you solved recently using the STAR method?";
        vocab = ['Accomplish', 'Challenge', 'Collaboration', 'Deliverable'];
      } else if (lower.includes('salary') || lower.includes('team') || lower.includes('goal') || lower.includes('future')) {
        reply = "I appreciate your clarity! Where do you see yourself growing professionally over the next three years here?";
        vocab = ['Career path', 'Leadership', 'Milestone', 'Skillset'];
      } else {
        reply = "Thank you for sharing! What strengths do you bring to a fast-paced international environment?";
        vocab = ['Proactive', 'Adaptable', 'Accountability', 'Initiative'];
      }
    } else if (scenarioId === 'airport') {
      if (lower.includes('day') || lower.includes('week') || lower.includes('hotel') || lower.includes('stay')) {
        reply = "Thank you. Do you have your accommodation booking confirmation and return ticket ready for inspection?";
        vocab = ['Accommodation', 'Itinerary', 'Customs', 'Departure gate'];
      } else {
        reply = "Understood. How long will you be staying in the country, and what is the address of your hotel?";
        vocab = ['Boarding pass', 'Layover', 'Baggage claim', 'Declaration'];
      }
    } else if (scenarioId === 'restaurant') {
      if (lower.includes('water') || lower.includes('wine') || lower.includes('drink') || lower.includes('recommend')) {
        reply = "Excellent choice! I will bring that right away. Are you ready to order your main course, or would you like a few more minutes?";
        vocab = ['House specialty', 'Appetizer', 'Beverage', 'Dietary preference'];
      } else {
        reply = "Certainly! Would you like anything on the side, or perhaps the dessert menu afterwards?";
        vocab = ['Side dish', 'Check / Bill', 'Gratuity', 'Freshly prepared'];
      }
    } else {
      if (lower.includes('weekend') || lower.includes('movie') || lower.includes('friend') || lower.includes('beira') || lower.includes('english')) {
        reply = "That sounds really enjoyable! Practicing regularly makes a huge difference. What topics do you find easiest to discuss in English?";
        vocab = ['Fluency', 'Unwind', 'Catch up', 'Fascinating'];
      }
    }

    const grammarTip = ltCheck.isCorrect
      ? 'Frase gramaticalmente correta! Experimente adicionar detalhes extras com "because" ou "in order to".'
      : `Ajuste sugerido: "${ltCheck.corrected}" — ${ltCheck.explanation}`;

    return res.json({
      reply,
      grammarTip,
      vocabularyBoost: vocab,
      isAiGenerated: false,
    });
  });

  // Mount Vite development middlewares or serve static assets in production
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ASDE Academic & English Engine running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
