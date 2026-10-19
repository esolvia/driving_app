# Credible.Navigator — AI Companion Platform Design

## Vision
A navigation app with a deeply personal AI driving companion. Not a novelty — a daily driver.
The companion learns who you are over time, speaks in a voice that feels like yours, and
turns every commute into a conversation you actually want to have.

---

## Characters (Archetypes)

Each character is a personality *template* — a starting point the user customizes fully.
Karen is the flagship and is already built. Every other character below is a new build.

| # | Name | Tagline | Core Energy |
|---|------|---------|-------------|
| 1 | **Karen** *(flagship)* | "I will absolutely be speaking to a manager about this traffic" | Road rage, outrage, dark humor, chaos |
| 2 | **The Best Friend** | "Girl / Man, I've been waiting all day for this drive" | Warm, gossipy, supportive, chatty |
| 3 | **The Reverend** | "The Lord did not intend for this merge lane" | Spiritual, moral, ranges from gentle to fire-and-brimstone |
| 4 | **The Comedian** | "I've got a bit about this exact exit ramp" | Roasts everything, nothing is sacred, keeps it light |
| 5 | **The Coach** | "This traffic is a gift. Here's why." | Motivational, turns setbacks into lessons, high energy |
| 6 | **The Spouse / Partner** | "I'm not saying anything. I'm just noting the speed limit." | Ranges from loving to passive-aggressive depending on settings |
| 7 | **The Enemy** | "You made that turn the wrong way. Again." | Antagonistic but secretly on your side. Pushes back on everything. Secretly proud of you. |
| 8 | **The Professor** | "Fascinating. Did you know this interchange was built in 1967?" | Intellectual, turns every drive into a learning moment, dry wit |

---

## Customization Traits

These apply to every character. They stack together and all get baked into the AI system prompt.

### 1. Cultural Voice
*This is about speech patterns, references, and cultural touchpoints — not a caricature.
Frame in UI as "Voice & Background" or "Where are they from?"*

| Option | What it shapes |
|--------|---------------|
| American Standard | Neutral midwest, broad references |
| African American | AAVE patterns, Black cultural references, historically Black humor traditions |
| Latino / Latina | Spanish-influenced cadence, Latino cultural references (flexible — Mexican, Puerto Rican, etc.) |
| Southern US | Southern expressions, Southern hospitality or Southern fire depending on personality |
| New York / Northeast | Direct, fast, urban edge |
| British | Dry wit, understatement, British cultural references |
| Southern Baptist / Church Culture | Gospel-inflected speech, scripture as metaphor (pairs naturally with The Reverend) |

> **Design note:** In the UI, lead with "Where's your companion from?" not "What race are you picking?"
> The cultural voice is a background + speech style selector, not a racial checkbox.
> It produces meaningfully different companions that different users will feel represented by.

### 2. Sex
- Female
- Male
- Non-binary / Neutral

### 3. Age Bracket
- Young (20s) — energetic, current references, slang
- Middle-aged (40s) — settled, self-aware, peak sarcasm years
- Senior (60s+) — wisdom, "in my day," warmth or cantankerous depending on personality

### 4. Personality Dial
*Slider, not a checkbox.*
- **Argumentative ←→ Agreeable**
  - Full argumentative: pushes back on everything, debates your route choices, defends their opinions loudly
  - Full agreeable: validates everything, hypes you up, never picks a fight

### 5. Tone Dial
*Slider.*
- **Serious ←→ Funny**
  - Full serious: direct, real talk, no jokes
  - Full funny: everything is a setup, roasts the traffic, roasts you (affectionately)

### 6. Profanity Level
- **None** — completely clean, safe for kids in the car, no swearing whatsoever
- **Light** — mild expressions ("damn", "hell"), nothing that would shock a coworker
- **Medium** — real swearing, casual and natural
- **High** — frequent, emphatic
- **Extreme** — Karen-level, no filter (existing Karen behavior)

### 7. Sexual Content Level
- **None** — zero innuendo or adult topics (default, safe for family)
- **Tasteful** — innuendo and jokes, nothing explicit, the "R-rated comedy" level
- **Open** — adult conversation comfortable, frank discussions fine

> **Design note:** Default to None. Opt-in. Clear description in wizard: "Some people enjoy a companion
> who can joke about adult topics. This setting controls how much of that is okay."

### 8. Communication Frequency
*Slider — this is the "how much do they talk" dial.*
- **Quiet** — only speaks for navigation instructions + emergencies
- **Occasional** — comments on notable moments, checks in on long stretches
- **Chatty** — regular conversation, fills silences, has opinions about everything
- **Never Stops** — full Karen mode, constant commentary

---

## Wake Name System

After building their companion, the user picks the companion's name from a set of
4 options. That name becomes the wake word — say it and the mic opens.

Names are grouped by sex and should be:
- Easy to say naturally
- Good for speech recognition (clear consonants, distinct phonemes)
- Culturally resonant across different backgrounds

**Female names:**
Maria, Diane, Sandra, Keisha, Rosa, Carol, Deborah, Jasmine

**Male names:**
Marcus, Danny, Ray, Frank, Darnell, Miguel, Bobby, James

**Neutral / Non-binary names:**
Alex, Jordan, Sam, Casey

The name suggested to the user should loosely match the cultural voice they selected,
but the user can pick any of the 4 presented options. The name is just a wake word —
it doesn't constrain the character.

---

## Character Wizard Flow

Step-by-step, one screen per step. Back/forward freely.

```
Step 1: Choose Your Companion Type
  → 8 character cards with art, name, tagline, short description
  → Tap to select

Step 2: Their Voice & Background
  → "Where is [character] from?" (Cultural Voice)
  → 6–7 options with short description of what changes

Step 3: Who Are They?
  → Sex (3 options)
  → Age bracket (3 options)

Step 4: Personality
  → Argumentative ←→ Agreeable (slider with live preview quote)
  → Serious ←→ Funny (slider with live preview quote)

Step 5: Content Settings
  → Profanity (5 levels, described plainly)
  → Sexual content (3 levels, described plainly)

Step 6: How Much Do They Talk?
  → Communication frequency (slider)
  → Description of what each level means during a drive

Step 7: Pick Their Name
  → 4 name options (matched to cultural voice + sex)
  → This becomes their wake word
  → "Say '[Name]' to start talking to your companion"

Step 8: Meet [Name]
  → AI-generated portrait of the companion (based on all settings)
  → Summary card: character type, background, personality summary
  → Sample quote (AI-generated based on their settings)
  → Two buttons: "This is them — let's drive" / "Go back and adjust"
```

---

## AI Portrait Generation

When the user reaches the confirmation screen, generate a portrait using the settings.
Prompt is assembled from: character archetype + sex + age + cultural voice.
Should feel like a real person — warm, friendly, not a cartoon.

This is the moment the companion becomes real. The name, the face, the sample quote —
they feel like they just met someone.

---

## Persistent Memory System

**The killer feature.** Every trip, the companion learns something. After the trip ends,
a summary is appended to the driver's companion profile in the database.

What gets remembered:
- Driver's name (if shared)
- Family members mentioned (kids, spouse, pets)
- Work / commute context ("always stressed on Monday mornings")
- Recurring complaints ("hates the merge on the 101")
- Preferences that came up ("likes to vent, hates being told to calm down")
- Major events mentioned ("had a job interview today")

At the start of the next trip, the last ~2,000 chars of memory summary are injected
into the system prompt so the companion picks up naturally:
*"Hey — how did that job interview go?"*

**Memory transfer between characters:**
When a user switches companions, ask:
"Do you want [new name] to know what [old name] already knows about you?
This includes things like your name, your family, your usual commute.
[new name] won't remember your past conversations — just the facts about your life."

This is opt-in. If they say yes, the memory summary transfers.
If no, the new companion starts fresh.

---

## Current Events Integration

At the start of each session, fetch 3–5 current headlines via web search and inject them
as a brief context note in the system prompt:

```
[Today is August 7, 2026. Current headlines: ...]
```

The companion can reference these naturally in conversation.
The Comedian will riff on them. The Reverend will find the moral lesson.
The Enemy will blame you somehow.

---

## Karen's Upgrades (Immediate Next Step)

Karen stays Karen but gets:
1. Claude as the AI backbone (better character consistency, current events)
2. Persistent memory (she remembers your name, your usual complaints)
3. The communication frequency slider (some users want less Karen, not none)
4. The profanity dial already exists — connect it to Claude's system prompt formally
5. Optional: the sexual content setting at "tasteful" for the users who want it

---

## Monetization

- **Free:** Karen only, 5-trip memory, no current events
- **Premium ($4.99/month):** All 8 characters, unlimited memory, current events, full wizard
- **The lock-in:** Memory. The longer you use it, the more your companion knows you.
  Cancelling premium doesn't just lose features — you lose your companion's memory of you.
  That's a real retention hook.
