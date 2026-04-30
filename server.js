// ============================================================
//  BotSeva — Complete WhatsApp AI Bot Backend
//  Stack: Node.js + Expres// ============================================================
//  BotSeva — Complete WhatsApp AI Bot Backend
//  Stack: Node.js + Express + Firebase + AI API
//  Deploy on: Railway.app (free)
// ============================================================

const express = require('express');
const cors    = require('cors');
const admin   = require('firebase-admin');

const app = express();
app.use(express.json());
app.use(cors());

// ============================================================
//  🔧 CONFIG — Fill these in with your real values
// ============================================================
const CONFIG = {
  // --- WhatsApp (from Meta Developer Dashboard) ---
  WA_VERIFY_TOKEN : 'botseva_verify_2024',   // ← You choose this string
  WA_ACCESS_TOKEN : 'YOUR_WA_ACCESS_TOKEN',  // ← From Meta Dashboard
  WA_PHONE_ID     : 'YOUR_PHONE_NUMBER_ID',  // ← From Meta Dashboard

  // --- AI API (OpenAI OR Anthropic — swap as needed) ---
  AI_PROVIDER     : 'openai',                // 'openai' or 'anthropic'
  AI_API_KEY      : 'YOUR_AI_API_KEY',       // ← From OpenAI/Anthropic
  AI_MODEL        : 'gpt-4o-mini',           // gpt-4o-mini (cheap) or claude-haiku

  // --- Admin Dashboard Password ---
  ADMIN_PASSWORD  : 'botseva@admin123',      // ← Change this!

  PORT            : process.env.PORT || 3000
};

// ============================================================
//  🔥 FIREBASE SETUP
//  1. Go to console.firebase.google.com
//  2. Create project → Project Settings → Service Accounts
//  3. Click "Generate new private key" → download JSON
//  4. Replace the serviceAccount object below with that JSON
// ============================================================
const serviceAccount = {
  "type": "service_account",
  "project_id": "YOUR_PROJECT_ID",
  "private_key_id": "YOUR_KEY_ID",
  "private_key": "YOUR_PRIVATE_KEY",
  "client_email": "YOUR_CLIENT_EMAIL",
  "client_id": "YOUR_CLIENT_ID",
  "auth_uri": "https://accounts.google.com/o/oauth2/auth",
  "token_uri": "https://oauth2.googleapis.com/token"
  // ← Paste full JSON from Firebase here
};

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
  databaseURL: `https://${serviceAccount.project_id}-default-rtdb.firebaseio.com`
});

const db = admin.firestore();

// ============================================================
//  🤖 AI BOT REPLY FUNCTION
//  Calls AI API with business context + customer message
// ============================================================
async function getAIReply(customerMessage, businessData, conversationHistory = []) {
  const systemPrompt = `You are a helpful WhatsApp customer service assistant for "${businessData.businessName}".

BUSINESS DETAILS:
- Type: ${businessData.businessType}
- Location: ${businessData.city}
- Timing: ${businessData.timing}
- Delivery: ${businessData.delivery}
- Payment Methods: ${(businessData.paymentMethods || []).join(', ')}
- Special Offers: ${businessData.specialOffer || 'None'}
- Address: ${businessData.address || 'Not provided'}

YOUR PERSONALITY: ${businessData.botTone || 'Friendly and helpful'}
YOUR NAME: ${businessData.botName || 'Assistant'}

FREQUENTLY ASKED QUESTIONS:
${(businessData.faqs || []).map((f, i) => `${i+1}. Q: ${f.question}\n   A: ${f.answer}`).join('\n')}

ESCALATION TOPICS (forward to human): ${businessData.escalateKeywords || 'complaints, refunds'}

RULES:
1. Keep replies SHORT — max 3 sentences. WhatsApp users don't read long messages.
2. Be conversational, warm, and helpful.
3. If the customer asks about escalation topics, say: "Let me connect you with our team directly. Please hold on! 🙏"
4. Always answer in the same language the customer writes in.
5. Use 1-2 relevant emojis per message — not more.
6. Never make up information not given above.
7. If unsure, say "Let me check and get back to you shortly!"`;

  const messages = [
    ...conversationHistory.slice(-6), // last 3 exchanges for context
    { role: 'user', content: customerMessage }
  ];

  if (CONFIG.AI_PROVIDER === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${CONFIG.AI_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: CONFIG.AI_MODEL,
        max_tokens: 200,
        messages: [{ role: 'system', content: systemPrompt }, ...messages]
      })
    });
    const data = await res.json();
    return data.choices?.[0]?.message?.content || "I'll get back to you shortly! 🙏";

  } else if (CONFIG.AI_PROVIDER === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': CONFIG.AI_API_KEY,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 200,
        system: systemPrompt,
        messages: messages
      })
    });
    const data = await res.json();
    return data.content?.[0]?.text || "I'll get back to you shortly! 🙏";
  }

  return "Hello! How can I help you today? 😊";
}

// ============================================================
//  📤 SEND WHATSAPP MESSAGE
// ============================================================
async function sendWhatsAppMessage(to, message) {
  const res = await fetch(
    `https://graph.facebook.com/v18.0/${CONFIG.WA_PHONE_ID}/messages`,
    {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${CONFIG.WA_ACCESS_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: to,
        type: 'text',
        text: { body: message }
      })
    }
  );
  const data = await res.json();
  if (data.error) console.error('WA Send Error:', data.error);
  return data;
}

// ============================================================
//  ✅ WEBHOOK VERIFICATION (Meta calls this once to verify)
// ============================================================
app.get('/webhook', (req, res) => {
  const mode      = req.query['hub.mode'];
  const token     = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === CONFIG.WA_VERIFY_TOKEN) {
    console.log('✅ Webhook verified by Meta');
    res.status(200).send(challenge);
  } else {
    console.error('❌ Webhook verification failed');
    res.sendStatus(403);
  }
});

// ============================================================
//  📩 RECEIVE WHATSAPP MESSAGES
// ============================================================
app.post('/webhook', async (req, res) => {
  // Always respond 200 immediately — Meta retries if you don't
  res.sendStatus(200);

  try {
    const entry   = req.body?.entry?.[0];
    const changes = entry?.changes?.[0];
    const value   = changes?.value;
    const msg     = value?.messages?.[0];
    const contact = value?.contacts?.[0];

    if (!msg) return; // not a message event

    const from        = msg.from;                      // customer phone
    const customerName = contact?.profile?.name || 'Customer';
    const msgType     = msg.type;
    const timestamp   = new Date(parseInt(msg.timestamp) * 1000);

    // Only handle text messages for now
    if (msgType !== 'text') {
      await sendWhatsAppMessage(from, "Sorry, I can only read text messages right now. Please type your question! 😊");
      return;
    }

    const userText = msg.text.body.trim();
    console.log(`📩 Message from ${customerName} (${from}): ${userText}`);

    // --- Get business data from Firebase ---
    // For multi-business: find business by phone number
    // For single business: use default config
    let businessData = null;
    try {
      const snap = await db.collection('businesses').limit(1).get();
      if (!snap.empty) businessData = snap.docs[0].data();
    } catch (e) {
      console.error('Firebase read error:', e.message);
    }

    // Fallback if no business data yet
    if (!businessData) {
      businessData = {
        businessName: 'BotSeva Business',
        botName: 'Assistant',
        botTone: 'Friendly and helpful',
        faqs: [],
        timing: '9 AM - 9 PM',
        delivery: 'Available',
        paymentMethods: ['UPI', 'Cash'],
        escalateKeywords: 'complaint, refund, urgent'
      };
    }

    // --- Check if this needs human escalation ---
    const escalateWords = (businessData.escalateKeywords || '').toLowerCase().split(',').map(w => w.trim());
    const needsEscalation = escalateWords.some(word => word && userText.toLowerCase().includes(word));

    // --- Get conversation history from Firebase ---
    let history = [];
    try {
      const convRef  = db.collection('conversations').doc(from);
      const convSnap = await convRef.get();
      if (convSnap.exists) history = convSnap.data().history || [];
    } catch (e) { /* ignore */ }

    // --- Get AI reply ---
    let botReply;
    if (needsEscalation) {
      botReply = `I understand this needs personal attention. Let me connect you with our team right away! 🙏\n\nSomeone will get back to you shortly.`;
      // Notify business owner
      try {
        await sendWhatsAppMessage(
          '91' + businessData.ownerWhatsapp,
          `🚨 *Escalation Alert*\n\nCustomer: ${customerName}\nNumber: ${from}\nMessage: "${userText}"\n\nPlease respond ASAP!`
        );
      } catch (e) { console.error('Escalation notify failed:', e.message); }
    } else {
      botReply = await getAIReply(userText, businessData, history);
    }

    // --- Send reply ---
    await sendWhatsAppMessage(from, botReply);

    // --- Save to Firebase ---
    const messageDoc = {
      from,
      customerName,
      userText,
      botReply,
      timestamp: admin.firestore.Timestamp.fromDate(timestamp),
      needsEscalation,
      status: needsEscalation ? 'escalated' : 'resolved'
    };

    // Save individual message
    await db.collection('messages').add(messageDoc);

    // Update conversation history
    const updatedHistory = [
      ...history,
      { role: 'user',      content: userText  },
      { role: 'assistant', content: botReply  }
    ].slice(-20); // keep last 10 exchanges

    await db.collection('conversations').doc(from).set({
      customerName,
      from,
      lastMessage: userText,
      lastReply: botReply,
      lastSeen: admin.firestore.Timestamp.now(),
      history: updatedHistory,
      totalMessages: (history.length / 2) + 1
    }, { merge: true });

    console.log(`✅ Replied to ${customerName}: ${botReply.slice(0, 60)}...`);

  } catch (err) {
    console.error('❌ Webhook handler error:', err.message);
  }
});

// ============================================================
//  📋 ONBOARDING FORM SUBMISSION (from your BotSeva frontend)
// ============================================================
app.post('/api/onboard', async (req, res) => {
  try {
    const formData = req.body;
    if (!formData.businessName || !formData.whatsappNumber) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Save to Firebase
    const docRef = await db.collection('businesses').add({
      ...formData,
      ownerWhatsapp: formData.whatsappNumber.replace('+91', '').replace(/\D/g, ''),
      createdAt: admin.firestore.Timestamp.now(),
      status: 'active',
      totalConversations: 0
    });

    console.log(`✅ New business onboarded: ${formData.businessName} (ID: ${docRef.id})`);
    res.json({ success: true, id: docRef.id, message: 'Business registered successfully!' });

  } catch (err) {
    console.error('❌ Onboard error:', err.message);
    res.status(500).json({ error: 'Failed to save. Please try again.' });
  }
});

// ============================================================
//  🔐 ADMIN API — Protected with password
// ============================================================
function adminAuth(req, res, next) {
  const pass = req.headers['x-admin-password'] || req.query.password;
  if (pass !== CONFIG.ADMIN_PASSWORD) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

// Dashboard Stats
app.get('/api/admin/stats', adminAuth, async (req, res) => {
  try {
    const [msgSnap, bizSnap, convSnap] = await Promise.all([
      db.collection('messages').get(),
      db.collection('businesses').get(),
      db.collection('conversations').get()
    ]);

    const messages  = msgSnap.docs.map(d => d.data());
    const escalated = messages.filter(m => m.needsEscalation).length;
    const today     = new Date(); today.setHours(0,0,0,0);
    const todayMsgs = messages.filter(m => m.timestamp?.toDate() >= today).length;

    res.json({
      totalMessages     : messages.length,
      totalBusinesses   : bizSnap.size,
      totalConversations: convSnap.size,
      escalatedToday    : escalated,
      messagesToday     : todayMsgs,
      resolvedRate      : messages.length > 0
        ? Math.round(((messages.length - escalated) / messages.length) * 100)
        : 100
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Recent Messages
app.get('/api/admin/messages', adminAuth, async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 50;
    const snap  = await db.collection('messages')
      .orderBy('timestamp', 'desc')
      .limit(limit)
      .get();

    const messages = snap.docs.map(doc => ({
      id: doc.id,
      ...doc.data(),
      timestamp: doc.data().timestamp?.toDate?.()?.toISOString() || new Date().toISOString()
    }));
    res.json(messages);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// All Conversations
app.get('/api/admin/conversations', adminAuth, async (req, res) => {
  try {
    const snap = await db.collection('conversations')
      .orderBy('lastSeen', 'desc')
      .limit(100)
      .get();

    const convs = snap.docs.map(doc => ({
      id: doc.id,
      ...doc.data(),
      lastSeen: doc.data().lastSeen?.toDate?.()?.toISOString() || new Date().toISOString()
    }));
    res.json(convs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// All Businesses
app.get('/api/admin/businesses', adminAuth, async (req, res) => {
  try {
    const snap = await db.collection('businesses').get();
    const businesses = snap.docs.map(doc => ({
      id: doc.id,
      ...doc.data(),
      createdAt: doc.data().createdAt?.toDate?.()?.toISOString()
    }));
    res.json(businesses);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Health check
app.get('/', (req, res) => {
  res.json({ status: 'BotSeva backend is running ✅', time: new Date().toISOString() });
});

app.listen(CONFIG.PORT, () => {
  console.log(`🚀 BotSeva backend running on port ${CONFIG.PORT}`);
  console.log(`📡 Webhook URL: https://YOUR-DOMAIN.railway.app/webhook`);
});
s + Firebase + AI API
//  Deploy on: Railway.app (free)
// ============================================================

const express = require('express');
const cors    = require('cors');
const admin   = require('firebase-admin');

const app = express();
app.use(express.json());
app.use(cors());

// ============================================================
//  🔧 CONFIG — Fill these in with your real values
// ============================================================
const CONFIG = {
  // --- WhatsApp (from Meta Developer Dashboard) ---
  WA_VERIFY_TOKEN : 'botseva_verify_2024',
  WA_ACCESS_TOKEN : 'EAAXXFLmYj18BRXa0daPIyugkweFZAuBEvNzVSX3RAf3gNSWECUztB5NCfSNfDZAM8kkr2qD0g3tZB4tjZACkEGFqpy5nMbFV1T4BZA5bKmI47J2ylNbZBuJ2SzCsfKER0PKcIncjRZA7hFME9vu0ivLvZANJrSHG4pRywQpUEpopVnZCG4efJcut1cmgIw1wwhxSATdDIklDkzaiZCZARDZA2OeMlQWN9FRsAnVx',
  WA_PHONE_ID     : '107899353535301255',

  // --- AI API (OpenAI OR Anthropic — swap as needed) ---
  AI_PROVIDER     : 'openai',                // 'openai' or 'anthropic'
  AI_API_KEY      : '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',
  AI_MODEL        : 'gpt-4o-mini',           // gpt-4o-mini (cheap) or claude-haiku

  // --- Admin Dashboard Password ---
  ADMIN_PASSWORD  : 'botseva@admin123',      // ← Change this!

  PORT            : process.env.PORT || 3000
};

// ============================================================
//  🔥 FIREBASE SETUP
//  1. Go to console.firebase.google.com
//  2. Create project → Project Settings → Service Accounts
//  3. Click "Generate new private key" → download JSON
//  4. Replace the serviceAccount object below with that JSON
// ============================================================
const serviceAccount = {
  "type": "service_account",
  "project_id": "botseva-8172b",
  "private_key_id": "4142b70122a36db41168751e456c6bd7c3bd7031",
  "private_key": "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQDBJRk5HFYGA1Nu\nF1QZ9tpJ2iRKHyA10tMWAG0VBrVl3t/ekpvm7QKcUWa17UNLA7gpB+f7T6u5y7WR\nhMeNG+Zh5kiiD7qWOsarnrF+HJXFZ4GKA4WYjupWOMeOkP4sCfH0U3TZrQivsKOL\nyrjlAz6LaCR+16PQxkA0gXbpskdeAmX0Fwx2GRG/8VbB/zZBHDAaoLJnnx2wdPY8\nx3WFrMWTLRuQsO+0XSADsTyxbRVoEOvIuLCs4Nx3kgnkltBS6tL0U/J0IwCpxO+i\ndxNHK1DBmC+27c6zD/dUzEiDIP57bZVWinKaZyLtxInWHWOr+f7fo7kw/HoIVgQU\n74QzQ6WBAgMBAAECggEADmZ78jJe5o1ebc2e912cileRj5YxAlpQ4ynOeDwbD7iV\ng+R167p9kJaQHB3Pv9rL4wFEJkxbHxvlUm9uKmLrYx62iSC3lmZU9Cw9iwvKDeEI\n+zeGgSicp6eNl19PmAx4xfDn/CfGx0SZ+Pz5GpgKlH3EBNIClHkHhfKmIUfpwsQ1\nNhoDlevbFqg6EN0zh1Tg/Vf+a7CPCFTZWrziQLIfXdkIIDrN2K6plXIs4uM/Nlos\nSGrjLNNVcixKabWQYh3lRmIOeF6DiPvqdLnMAfG0gppiw1lekTxIJCpvidRpB7jD\nEZF/3dqO0HcsUO4xVBlYv4sX0TysPUhzxIO6l1cR8QKBgQDzuZVSzPtTDUA3aQ0o\nWLu++sza61fPQ5L+eMjH28XLj+F+1z3ouZv2x9ROSPUWmZ2xQ32SC+B6OceG31AN\nHm1H44xAuExLZLuP8ILvDKJH/tQf7U0a3uurCchfCf6SUO/g0U8n3LPbxfseZoeE\ntj0qm1EwiuSx4ORapczmc113CQKBgQDK319OmeLlKoWZanTlSgbp2Y7GfN54uXWt\nVp0+NXRkaMio9RMyzloXnIM0sEPOyLgd7DzUo+9a8gh18uaydNN/cjYu9E4P16G7\njpNtSiZoqUGm8GdnNo4IB3Ot8SrCmxDikZewQg8w1dH/R8sWaiFTKnZTI61FM+qU\naeITsXuguQKBgGh6f9aU5I//uC2IrQlEsIb4AGVASc4hy5umr3ttbOcMcL/tCS8A\nkilCFHLSt63OgFkC84tt5/a9WhkpFanqBzKwCumbl6kiL31OvvI22kI+rTRah5kj\nQqd5dBm5sRWL+KjJUUNnSvrFbhbkIOf1L1daaX2DrPHL1Fg/hwyrG7/xAoGBAIsc\nTlMsjHxOAxxm9k8/yqvSBegvObIYogvBR8OfjfdILshEfOyquPZV2VZow6Zo1m+W\nTUQWQYvgSVLvw6d9GoXawDLETT7pwrpEku0vGlVMMnuRf6Yzr4Lr8TPGGmclQ5fI\n8/Xl5lq7U+szxJvTHJTVmht6bFb2uZUZYe/VFQvpAoGAIJNgYlzmuDxx54ulh9rT\nz2SLWPdJaJP+b4oL+gmb8+LS4RTANXzCAX73rbki9D50daf1gXkwodswat/qCrgE\nrkpt0AD684IZCO1KwlHV/pOMYFrE/1tSc2M5/1NDEtumYfVcEId+IviBlM8G61RI\n732JYnriqbnwqk5H2e2O9Gs=\n-----END PRIVATE KEY-----\n",
  "client_email": "firebase-adminsdk-fbsvc@botseva-8172b.iam.gserviceaccount.com",
  "client_id": "106465277581376326281",
  "auth_uri": "https://accounts.google.com/o/oauth2/auth",
  "token_uri": "https://oauth2.googleapis.com/token",
  "auth_provider_x509_cert_url": "https://www.googleapis.com/oauth2/v1/certs",
  "client_x509_cert_url": "https://www.googleapis.com/robot/v1/metadata/x509/firebase-adminsdk-fbsvc%40botseva-8172b.iam.gserviceaccount.com",
  "universe_domain": "googleapis.com"
};

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
  databaseURL: `https://${serviceAccount.project_id}-default-rtdb.firebaseio.com`
});

const db = admin.firestore();

// ============================================================
//  🤖 AI BOT REPLY FUNCTION
//  Calls AI API with business context + customer message
// ============================================================
async function getAIReply(customerMessage, businessData, conversationHistory = []) {
  const systemPrompt = `You are a helpful WhatsApp customer service assistant for "${businessData.businessName}".

BUSINESS DETAILS:
- Type: ${businessData.businessType}
- Location: ${businessData.city}
- Timing: ${businessData.timing}
- Delivery: ${businessData.delivery}
- Payment Methods: ${(businessData.paymentMethods || []).join(', ')}
- Special Offers: ${businessData.specialOffer || 'None'}
- Address: ${businessData.address || 'Not provided'}

YOUR PERSONALITY: ${businessData.botTone || 'Friendly and helpful'}
YOUR NAME: ${businessData.botName || 'Assistant'}

FREQUENTLY ASKED QUESTIONS:
${(businessData.faqs || []).map((f, i) => `${i+1}. Q: ${f.question}\n   A: ${f.answer}`).join('\n')}

ESCALATION TOPICS (forward to human): ${businessData.escalateKeywords || 'complaints, refunds'}

RULES:
1. Keep replies SHORT — max 3 sentences. WhatsApp users don't read long messages.
2. Be conversational, warm, and helpful.
3. If the customer asks about escalation topics, say: "Let me connect you with our team directly. Please hold on! 🙏"
4. Always answer in the same language the customer writes in.
5. Use 1-2 relevant emojis per message — not more.
6. Never make up information not given above.
7. If unsure, say "Let me check and get back to you shortly!"`;

  const messages = [
    ...conversationHistory.slice(-6), // last 3 exchanges for context
    { role: 'user', content: customerMessage }
  ];

  if (CONFIG.AI_PROVIDER === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${CONFIG.AI_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: CONFIG.AI_MODEL,
        max_tokens: 200,
        messages: [{ role: 'system', content: systemPrompt }, ...messages]
      })
    });
    const data = await res.json();
    return data.choices?.[0]?.message?.content || "I'll get back to you shortly! 🙏";

  } else if (CONFIG.AI_PROVIDER === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': CONFIG.AI_API_KEY,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 200,
        system: systemPrompt,
        messages: messages
      })
    });
    const data = await res.json();
    return data.content?.[0]?.text || "I'll get back to you shortly! 🙏";
  }

  return "Hello! How can I help you today? 😊";
}

// ============================================================
//  📤 SEND WHATSAPP MESSAGE
// ============================================================
async function sendWhatsAppMessage(to, message) {
  const res = await fetch(
    `https://graph.facebook.com/v18.0/${CONFIG.WA_PHONE_ID}/messages`,
    {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${CONFIG.WA_ACCESS_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: to,
        type: 'text',
        text: { body: message }
      })
    }
  );
  const data = await res.json();
  if (data.error) console.error('WA Send Error:', data.error);
  return data;
}

// ============================================================
//  ✅ WEBHOOK VERIFICATION (Meta calls this once to verify)
// ============================================================
app.get('/webhook', (req, res) => {
  const mode      = req.query['hub.mode'];
  const token     = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === CONFIG.WA_VERIFY_TOKEN) {
    console.log('✅ Webhook verified by Meta');
    res.status(200).send(challenge);
  } else {
    console.error('❌ Webhook verification failed');
    res.sendStatus(403);
  }
});

// ============================================================
//  📩 RECEIVE WHATSAPP MESSAGES
// ============================================================
app.post('/webhook', async (req, res) => {
  // Always respond 200 immediately — Meta retries if you don't
  res.sendStatus(200);

  try {
    const entry   = req.body?.entry?.[0];
    const changes = entry?.changes?.[0];
    const value   = changes?.value;
    const msg     = value?.messages?.[0];
    const contact = value?.contacts?.[0];

    if (!msg) return; // not a message event

    const from        = msg.from;                      // customer phone
    const customerName = contact?.profile?.name || 'Customer';
    const msgType     = msg.type;
    const timestamp   = new Date(parseInt(msg.timestamp) * 1000);

    // Only handle text messages for now
    if (msgType !== 'text') {
      await sendWhatsAppMessage(from, "Sorry, I can only read text messages right now. Please type your question! 😊");
      return;
    }

    const userText = msg.text.body.trim();
    console.log(`📩 Message from ${customerName} (${from}): ${userText}`);

    // --- Get business data from Firebase ---
    // For multi-business: find business by phone number
    // For single business: use default config
    let businessData = null;
    try {
      const snap = await db.collection('businesses').limit(1).get();
      if (!snap.empty) businessData = snap.docs[0].data();
    } catch (e) {
      console.error('Firebase read error:', e.message);
    }

    // Fallback if no business data yet
    if (!businessData) {
      businessData = {
        businessName: 'BotSeva Business',
        botName: 'Assistant',
        botTone: 'Friendly and helpful',
        faqs: [],
        timing: '9 AM - 9 PM',
        delivery: 'Available',
        paymentMethods: ['UPI', 'Cash'],
        escalateKeywords: 'complaint, refund, urgent'
      };
    }

    // --- Check if this needs human escalation ---
    const escalateWords = (businessData.escalateKeywords || '').toLowerCase().split(',').map(w => w.trim());
    const needsEscalation = escalateWords.some(word => word && userText.toLowerCase().includes(word));

    // --- Get conversation history from Firebase ---
    let history = [];
    try {
      const convRef  = db.collection('conversations').doc(from);
      const convSnap = await convRef.get();
      if (convSnap.exists) history = convSnap.data().history || [];
    } catch (e) { /* ignore */ }

    // --- Get AI reply ---
    let botReply;
    if (needsEscalation) {
      botReply = `I understand this needs personal attention. Let me connect you with our team right away! 🙏\n\nSomeone will get back to you shortly.`;
      // Notify business owner
      try {
        await sendWhatsAppMessage(
          '91' + businessData.ownerWhatsapp,
          `🚨 *Escalation Alert*\n\nCustomer: ${customerName}\nNumber: ${from}\nMessage: "${userText}"\n\nPlease respond ASAP!`
        );
      } catch (e) { console.error('Escalation notify failed:', e.message); }
    } else {
      botReply = await getAIReply(userText, businessData, history);
    }

    // --- Send reply ---
    await sendWhatsAppMessage(from, botReply);

    // --- Save to Firebase ---
    const messageDoc = {
      from,
      customerName,
      userText,
      botReply,
      timestamp: admin.firestore.Timestamp.fromDate(timestamp),
      needsEscalation,
      status: needsEscalation ? 'escalated' : 'resolved'
    };

    // Save individual message
    await db.collection('messages').add(messageDoc);

    // Update conversation history
    const updatedHistory = [
      ...history,
      { role: 'user',      content: userText  },
      { role: 'assistant', content: botReply  }
    ].slice(-20); // keep last 10 exchanges

    await db.collection('conversations').doc(from).set({
      customerName,
      from,
      lastMessage: userText,
      lastReply: botReply,
      lastSeen: admin.firestore.Timestamp.now(),
      history: updatedHistory,
      totalMessages: (history.length / 2) + 1
    }, { merge: true });

    console.log(`✅ Replied to ${customerName}: ${botReply.slice(0, 60)}...`);

  } catch (err) {
    console.error('❌ Webhook handler error:', err.message);
  }
});

// ============================================================
//  📋 ONBOARDING FORM SUBMISSION (from your BotSeva frontend)
// ============================================================
app.post('/api/onboard', async (req, res) => {
  try {
    const formData = req.body;
    if (!formData.businessName || !formData.whatsappNumber) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Save to Firebase
    const docRef = await db.collection('businesses').add({
      ...formData,
      ownerWhatsapp: formData.whatsappNumber.replace('+91', '').replace(/\D/g, ''),
      createdAt: admin.firestore.Timestamp.now(),
      status: 'active',
      totalConversations: 0
    });

    console.log(`✅ New business onboarded: ${formData.businessName} (ID: ${docRef.id})`);
    res.json({ success: true, id: docRef.id, message: 'Business registered successfully!' });

  } catch (err) {
    console.error('❌ Onboard error:', err.message);
    res.status(500).json({ error: 'Failed to save. Please try again.' });
  }
});

// ============================================================
//  🔐 ADMIN API — Protected with password
// ============================================================
function adminAuth(req, res, next) {
  const pass = req.headers['x-admin-password'] || req.query.password;
  if (pass !== CONFIG.ADMIN_PASSWORD) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

// Dashboard Stats
app.get('/api/admin/stats', adminAuth, async (req, res) => {
  try {
    const [msgSnap, bizSnap, convSnap] = await Promise.all([
      db.collection('messages').get(),
      db.collection('businesses').get(),
      db.collection('conversations').get()
    ]);

    const messages  = msgSnap.docs.map(d => d.data());
    const escalated = messages.filter(m => m.needsEscalation).length;
    const today     = new Date(); today.setHours(0,0,0,0);
    const todayMsgs = messages.filter(m => m.timestamp?.toDate() >= today).length;

    res.json({
      totalMessages     : messages.length,
      totalBusinesses   : bizSnap.size,
      totalConversations: convSnap.size,
      escalatedToday    : escalated,
      messagesToday     : todayMsgs,
      resolvedRate      : messages.length > 0
        ? Math.round(((messages.length - escalated) / messages.length) * 100)
        : 100
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Recent Messages
app.get('/api/admin/messages', adminAuth, async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 50;
    const snap  = await db.collection('messages')
      .orderBy('timestamp', 'desc')
      .limit(limit)
      .get();

    const messages = snap.docs.map(doc => ({
      id: doc.id,
      ...doc.data(),
      timestamp: doc.data().timestamp?.toDate?.()?.toISOString() || new Date().toISOString()
    }));
    res.json(messages);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// All Conversations
app.get('/api/admin/conversations', adminAuth, async (req, res) => {
  try {
    const snap = await db.collection('conversations')
      .orderBy('lastSeen', 'desc')
      .limit(100)
      .get();

    const convs = snap.docs.map(doc => ({
      id: doc.id,
      ...doc.data(),
      lastSeen: doc.data().lastSeen?.toDate?.()?.toISOString() || new Date().toISOString()
    }));
    res.json(convs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// All Businesses
app.get('/api/admin/businesses', adminAuth, async (req, res) => {
  try {
    const snap = await db.collection('businesses').get();
    const businesses = snap.docs.map(doc => ({
      id: doc.id,
      ...doc.data(),
      createdAt: doc.data().createdAt?.toDate?.()?.toISOString()
    }));
    res.json(businesses);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Health check
app.get('/', (req, res) => {
  res.json({ status: 'BotSeva backend is running ✅', time: new Date().toISOString() });
});

app.listen(CONFIG.PORT, () => {
  console.log(`🚀 BotSeva backend running on port ${CONFIG.PORT}`);
  console.log(`📡 Webhook URL: https://YOUR-DOMAIN.railway.app/webhook`);
});
