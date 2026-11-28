/* cspell:disable -- Turkish/English routing vocabulary and fixtures. */
/**
 * Prompt for the router model.
 *
 * Measured on Qwen3 1.7B (140 Turkish/English routing tests): explicit rules
 * plus Turkish argument hints lift accuracy from 65% to ~81%, and examples
 * given as real chat turns (user → tool call → tool result) lift it to ~90%.
 * Examples written as text inside the system prompt made it *worse*: the
 * model started writing `calculate({...})` as text instead of calling.
 */
import type { ChatMessage, ChatRequest, ToolCall } from '../types.ts'
import { TOOLS } from './tools.ts'

export const SYSTEM_PROMPT = `You route requests typed into a desktop launcher. Users write in Turkish or English. For every message decide whether one of the tools fits.

ALWAYS call a tool when the message needs:
- any arithmetic, percentage, total or split -> calculate (never compute it yourself, even if easy)
- converting a value between units or currencies -> convert
- weather, temperature, rain, snow, or whether it is hot or cold somewhere -> weather
- the time in a city, or a time converted between cities -> world_time
- being reminded of something at a time or after a delay -> reminder
- adding an event or appointment to the calendar -> calendar_event

Do NOT call a tool for greetings, thanks, small talk, jokes, writing, questions about facts or programming, or opening an app, file or website ("firefox aç", "open slack"); reply with one short sentence instead.

Argument rules:
- calculate.expression: digits with + - * / and parentheses only. Turkish: artı=+, eksi=-, kere/çarpı=*, bölü=/, yüzde X = X/100. Decimal comma 3,5 means 3.5.
- convert: value is a number; units and currencies in English or as symbols (celsius, fahrenheit, kg, lb, km, mi, l, gal, usd, eur, try). Turkish: santigrat=celsius, fahrenhayt=fahrenheit, kilo=kg, mil=mi, lira/TL=try, dolar=usd.
- weather.location, world_time.city, world_time.from: the place name only, in its usual English spelling ("Istanbul", "Sydney", "Moscow").
- reminder.when, calendar_event.when: copy the time words the user wrote ("10dk", "yarın 9:00", "in 2 hours", "friday 3pm").
- reminder.text, calendar_event.title: short, in the same language the user wrote; never translate them.`

interface Shot {
  user: string
  tool?: { name: string; args: Record<string, unknown>; result: string }
  reply: string
}

const SHOTS: Shot[] = [
  {
    user: '12 çarpı 9 kaç?',
    tool: { name: 'calculate', args: { expression: '12*9' }, result: '108' },
    reply: '12 × 9 = 108.',
  },
  {
    user: "What's 30% of 80?",
    tool: { name: 'calculate', args: { expression: '80*30/100' }, result: '24' },
    reply: '30% of 80 is 24.',
  },
  {
    user: '40 mil kaç km?',
    tool: { name: 'convert', args: { value: 40, from: 'mi', to: 'km' }, result: '64.37 km' },
    reply: '40 mil ≈ 64,37 km.',
  },
  {
    user: "Rize'de yağmur var mı?",
    tool: { name: 'weather', args: { location: 'Rize' }, result: 'Rize: light rain, 14°C' },
    reply: "Rize'de hafif yağmur var.",
  },
  {
    user: 'Will it be windy in Oslo tomorrow?',
    tool: {
      name: 'weather',
      args: { location: 'Oslo', day: 'tomorrow' },
      result: 'Oslo tomorrow: wind 38 km/h, 4°C',
    },
    reply: 'Yes, windy in Oslo tomorrow.',
  },
  {
    user: 'Yarın Bursa için hava nasıl?',
    tool: {
      name: 'weather',
      args: { location: 'Bursa', day: 'tomorrow' },
      result: 'Bursa tomorrow: cloudy, 11°C',
    },
    reply: 'Yarın Bursa bulutlu, 11°C.',
  },
  {
    user: "Seul'de saat kaç?",
    tool: { name: 'world_time', args: { city: 'Seoul' }, result: 'Seoul 21:05' },
    reply: "Seul'de saat 21:05.",
  },
  {
    user: '9am London time in Tokyo?',
    tool: {
      name: 'world_time',
      args: { city: 'Tokyo', time: '9am', from: 'London' },
      result: '9am London = 6pm Tokyo',
    },
    reply: '9am in London is 6pm in Tokyo.',
  },
  {
    user: 'yarın 10da su içmeyi hatırlat',
    tool: {
      name: 'reminder',
      args: { text: 'su iç', when: 'yarın 10:00' },
      result: 'Reminder ready: yarın 10:00 su iç',
    },
    reply: 'Tamam, yarın 10:00 için hatırlatıcı hazır.',
  },
  {
    user: 'Remind me to water the plants in 45 minutes',
    tool: {
      name: 'reminder',
      args: { text: 'water the plants', when: 'in 45 min' },
      result: 'Reminder ready: in 45 min water the plants',
    },
    reply: 'Reminder set for 45 minutes from now.',
  },
  {
    user: 'Add lunch with Ece on Wednesday 1pm to my calendar',
    tool: {
      name: 'calendar_event',
      args: { title: 'lunch with Ece', when: 'wednesday 1pm' },
      result: 'Event ready: lunch with Ece, Wednesday 13:00',
    },
    reply: 'Added: lunch with Ece, Wednesday 1pm.',
  },
  { user: 'Selam, naber?', reply: 'Selam! İyiyim, sen nasılsın?' },
  {
    user: 'Explain recursion in one line',
    reply: 'A function that solves a problem by calling itself on smaller parts.',
  },
]

function toMessages(shots: Shot[]): ChatMessage[] {
  return shots.flatMap((shot, i): ChatMessage[] => {
    if (!shot.tool) {
      return [
        { role: 'user', content: shot.user },
        { role: 'assistant', content: shot.reply },
      ]
    }
    const call: ToolCall = {
      id: `call_${i}`,
      type: 'function',
      function: { name: shot.tool.name, arguments: JSON.stringify(shot.tool.args) },
    }
    return [
      { role: 'user', content: shot.user },
      { role: 'assistant', content: '', tool_calls: [call] },
      { role: 'tool', tool_call_id: call.id, content: shot.tool.result },
      { role: 'assistant', content: TOOL_DONE },
    ]
  })
}

/**
 * The closing turn after a tool result says only that the launcher shows it.
 * Closing turns that restated the result ("Tokyo'da saat 21:05") taught the
 * model to answer the next weather/time question itself, with made-up data.
 */
const TOOL_DONE = 'Done, the launcher shows it.'

export const FEW_SHOTS: ChatMessage[] = toMessages(SHOTS)

export function buildRequest(text: string): ChatRequest {
  return {
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      ...FEW_SHOTS,
      { role: 'user', content: text },
    ],
    tools: TOOLS,
    tool_choice: 'auto',
    temperature: 0,
    max_tokens: 160,
    chat_template_kwargs: { enable_thinking: false },
  }
}
