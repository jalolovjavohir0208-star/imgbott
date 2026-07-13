require("dotenv").config();
const TelegramBot = require("node-telegram-bot-api");

// BOT_TOKEN mavjudligini tekshirish
const token = process.env.BOT_TOKEN;
if (!token) {
  console.error("FATAL ERROR: BOT_TOKEN .env faylida topilmadi!");
  process.exit(1);
}

// Telegram botni sozlash (IPv4 ga majburlash bilan ETIMEDOUT xatosining oldi olinadi)
const bot = new TelegramBot(token, {
  polling: true,
  request: {
    agentOptions: {
      family: 4, // IPv4 dan foydalanish (IPv6 timeout muammosi uchun workaround)
    },
  },
});

// Cooldown uchun xotira
const cooldowns = new Map();
const COOLDOWN_TIME = 15000; // 15 soniya

/**
 * Ma'lum muddat kutish uchun yordamchi funksiya
 * @param {number} ms Millisoniyalar
 * @returns {Promise}
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Pollinations AI uchun URL shakllantirish
 * @param {string} prompt Foydalanuvchi matni
 * @returns {string} Tayyor URL
 */
function buildImageUrl(prompt) {
  const encodedPrompt = encodeURIComponent(prompt);
  // Har safar unikal rasm bo'lishi uchun tasodifiy seed
  const seed = Math.floor(Math.random() * 1000000000);
  return `https://image.pollinations.ai/prompt/${encodedPrompt}?width=1024&height=1024&seed=${seed}&nologo=true&enhance=true`;
}

/**
 * Rasmni fetch orqali yuklab olish va Buffer ga o'girish, xatolikda qayta urinish (Retry)
 * @param {string} prompt Foydalanuvchi matni
 * @param {number} retries Qayta urinishlar soni
 * @returns {Promise<Buffer>} Rasm Buffer holatida
 */
async function generateImageBuffer(prompt, retries = 3) {
  const url = buildImageUrl(prompt);

  for (let i = 0; i < retries; i++) {
    try {
      const response = await fetch(url);

      if (!response.ok) {
        throw new Error(`API HTTP xato qaytardi: ${response.status}`);
      }

      const arrayBuffer = await response.arrayBuffer();
      return Buffer.from(arrayBuffer);
    } catch (error) {
      console.warn(
        `[GenerateImage] Urinish ${i + 1}/${retries} muvaffaqiyatsiz bo'ldi:`,
        error.message,
      );
      if (i === retries - 1) {
        throw new Error("Barcha urinishlar muvaffaqiyatsiz bo'ldi.");
      }
      // Qayta urinishdan oldin 2 soniya kutish
      await sleep(2000);
    }
  }
}

/**
 * Foydalanuvchining spam qilmasligini tekshirish (Cooldown logic)
 * @param {number|string} userId Telegram user ID
 * @returns {object} { allowed: boolean, timeLeft: number }
 */
function checkCooldown(userId) {
  const now = Date.now();

  if (cooldowns.has(userId)) {
    const expirationTime = cooldowns.get(userId) + COOLDOWN_TIME;

    if (now < expirationTime) {
      const timeLeft = Math.ceil((expirationTime - now) / 1000);
      return { allowed: false, timeLeft };
    }
  }

  // Yangi vaqtni belgilash
  cooldowns.set(userId, now);
  return { allowed: true };
}

/**
 * Asosiy promptni qabul qilib, rasmni jo'natish mantiq qismi
 * @param {object} msg Telegram message obyekti
 * @param {string} prompt Matn/prompt
 */
async function handlePrompt(msg, prompt) {
  const chatId = msg.chat.id;
  const userId = msg.from.id;

  if (!prompt || prompt.trim() === "") {
    return bot.sendMessage(
      chatId,
      "Iltimos, rasm yaratish uchun matn kiriting.\nMisol uchun: `/img Qorli tog'lardagi kiberpank uy`",
      { parse_mode: "Markdown" },
    );
  }

  // Cooldown tekshiruvi
  const cooldown = checkCooldown(userId);
  if (!cooldown.allowed) {
    return bot.sendMessage(
      chatId,
      `Biroz kuting! Iltimos, keyingi rasmni so'rash uchun yana ${cooldown.timeLeft} soniya kuting.`,
    );
  }

  const processingMsg = await bot.sendMessage(
    chatId,
    "⏳ Rasm generatsiya qilinmoqda. Bu biroz vaqt olishi mumkin, iltimos kuting...",
  );

  try {
    const imageBuffer = await generateImageBuffer(prompt, 3);

    await bot.sendPhoto(chatId, imageBuffer, {
      caption: `🎨 *Sizning so'rovingiz:* ${prompt}\n\n🤖 @${(await bot.getMe()).username} orqali yaratildi.`,
      parse_mode: "Markdown",
    });

    // Kutish xabarini o'chirib tashlash
    await bot.deleteMessage(chatId, processingMsg.message_id);
  } catch (error) {
    console.error(`[Xato User: ${userId}]:`, error);

    bot.sendMessage(
      chatId,
      "❌ Kechirasiz, rasmni yaratishda xatolik yuz berdi. Iltimos, keyinroq qaytadan urinib ko'ring yoki boshqa so'z kiriting.",
    );
    // Kutish xabarini o'chirishga harakat qilish (xato berganda)
    bot.deleteMessage(chatId, processingMsg.message_id).catch(() => {});
  }
}

/* ================== KOMANDALAR VA HANDLERLAR ================== */

// /start komandasi
bot.onText(/^\/start$/, (msg) => {
  const text =
    "Salom! Men siz yozgan matn asosida sun'iy intellekt orqali rasm generatsiya qilib beruvchi botman.\n\n" +
    "Menga shunchaki istalgan matnni yuboring yoki `/img <matn>` komandasidan foydalaning.";
  bot.sendMessage(msg.chat.id, text, { parse_mode: "Markdown" });
});

// /help komandasi
bot.onText(/^\/help$/, (msg) => {
  const text =
    "Rasm yaratish uchun menga oddiy chatga yozgandek matn yuboring.\n\n" +
    "Misol uchun:\n" +
    "- Qizil mashina yomg'irli shaharda\n" +
    "- `/img Mushuk kosmosda`";
  bot.sendMessage(msg.chat.id, text, { parse_mode: "Markdown" });
});

// /img komandasi va parametrini ushlash
bot.onText(/^\/img(?:\s+(.+))?$/, (msg, match) => {
  const prompt = match[1] || "";
  handlePrompt(msg, prompt);
});

// Barcha oddiy xabarlarni ushlash (Faqat matn yuborilganda prompt deb olish)
bot.on("message", (msg) => {
  // Agar matn bo'lmasa, e'tibor bermaymiz
  if (!msg.text) return;

  // Komandalar (/start, /help, /img) allaqachon yuqoridagi handler'lar tomonidan ushlanadi.
  // Ularni bu yerda ignor qilishimiz kerak.
  if (
    msg.text.startsWith("/start") ||
    msg.text.startsWith("/help") ||
    msg.text.startsWith("/img")
  ) {
    return;
  }

  // Har qanday boshqa matnni rasm uchun prompt deb qabul qilamiz
  handlePrompt(msg, msg.text);
});

/* ================= GLOBAL XATOLARNI BOSHQARISH ================= */

bot.on("polling_error", (error) => {
  console.error("[Polling Error]:", error.code, error.message);
});

process.on("unhandledRejection", (reason, promise) => {
  console.error("[Unhandled Rejection - Kutilmagan Promise xatosi]:", reason);
});

process.on("uncaughtException", (error) => {
  console.error("[Uncaught Exception - Ushlanmagan xato]:", error);
});

console.log("Bot muvaffaqiyatli ishga tushdi va xabarlarni kutmoqda...");
