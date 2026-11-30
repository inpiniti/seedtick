// episode-locales.mjs — 7개 로케일의 단일 진실 공급원(SSOT)
//
// RSS 피드, 금칙어, 문자셋 검증, 프롬프트 말투, 시드 후보를 한 곳에서 정의한다.
// 파서(episode-parser.mjs)와 배치 생성기(generate-animal-episodes.mjs)가 공용으로 쓴다.

export const LOCALE_ORDER = ['en', 'ko', 'ja', 'zh', 'es', 'fr', 'de'];

/** 16종 동물의 현지어 이름. 순서는 ANIMAL_SPECIES_IDS 와 1:1. */
export const SPECIES_NAMES = {
  en: ['Penguin', 'Cat', 'Dog', 'Rabbit', 'Bear', 'Fox', 'Panda', 'Koala', 'Squirrel', 'Raccoon', 'Polar Bear', 'Owl', 'Deer', 'Elephant', 'Hedgehog', 'Frog'],
  ko: ['펭귄', '고양이', '강아지', '토끼', '곰', '여우', '판다', '코알라', '다람쥐', '너구리', '북극곰', '올빼미', '사슴', '코끼리', '고슴도치', '개구리'],
  ja: ['ペンギン', '猫', '犬', 'うさぎ', 'くま', 'きつね', 'パンダ', 'コアラ', 'リス', 'アライグマ', 'シロクマ', 'フクロウ', 'シカ', 'ゾウ', 'ハリネズミ', 'カエル'],
  zh: ['企鹅', '猫', '狗', '兔子', '熊', '狐狸', '熊猫', '考拉', '松鼠', '浣熊', '北极熊', '猫头鹰', '鹿', '大象', '刺猬', '青蛙'],
  es: ['Pingüino', 'Gato', 'Perro', 'Conejo', 'Oso', 'Zorro', 'Panda', 'Koala', 'Ardilla', 'Mapache', 'Oso polar', 'Búho', 'Ciervo', 'Elefante', 'Erizo', 'Rana'],
  fr: ['Pingouin', 'Chat', 'Chien', 'Lapin', 'Ours', 'Renard', 'Panda', 'Koala', 'Écureuil', 'Raton laveur', 'Ours polaire', 'Hibou', 'Cerf', 'Éléphant', 'Hérisson', 'Grenouille'],
  de: ['Pinguin', 'Katze', 'Hund', 'Hase', 'Bär', 'Fuchs', 'Panda', 'Koala', 'Eichhörnchen', 'Waschbär', 'Eisbär', 'Eule', 'Hirsch', 'Elefant', 'Igel', 'Frosch'],
};

const SPECIES_IDS = [
  'penguin', 'cat', 'dog', 'rabbit', 'bear', 'fox', 'panda', 'koala',
  'squirrel', 'raccoon', 'polar-bear', 'owl', 'deer', 'elephant', 'hedgehog', 'frog',
];

/** 동물 화자 별칭: 영문 ID + 7개국 이름 → ID. */
export function buildSpeakerAliases() {
  const aliases = {};
  for (const id of SPECIES_IDS) {
    aliases[id] = id;
    aliases[id.replace(/-/g, '')] = id;
    aliases[id.replace(/-/g, '_')] = id;
  }
  for (const locale of LOCALE_ORDER) {
    SPECIES_NAMES[locale].forEach((name, i) => {
      aliases[name.toLowerCase()] = SPECIES_IDS[i];
      // 띄어쓰기 제거 변형 (Polar Bear → polarbear 이미 위에서 처리)
      aliases[name.toLowerCase().replace(/\s+/g, '')] = SPECIES_IDS[i];
    });
  }
  return aliases;
}

/** 언어별 스크립트 검증 규칙. */
const SCRIPT_RULES = {
  ko: {
    minLen: 16, maxLen: 110, minTargetChars: 6, maxLatin: 14,
    target: /[가-힣]/g, forbidden: /[\u3400-\u4DBF\u4E00-\u9FFF]{2}|[\u3040-\u30FF]/,
  },
  ja: {
    minLen: 14, maxLen: 110, minTargetChars: 4, maxLatin: 40,
    target: /[\u3040-\u30FF]/g, forbidden: /[\uAC00-\uD7A3]/,
  },
  zh: {
    minLen: 12, maxLen: 100, minTargetChars: 6, maxLatin: 30,
    target: /[\u4E00-\u9FFF]/g, forbidden: /[\uAC00-\uD7A3\u3040-\u30FF]/,
  },
  en: {
    minLen: 24, maxLen: 165, minTargetChars: 16, maxLatin: 165,
    target: /[A-Za-zÀ-ÿ]/g, forbidden: /[\uAC00-\uD7A3\u3040-\u30FF\u4E00-\u9FFF]/,
  },
  es: {
    minLen: 24, maxLen: 165, minTargetChars: 16, maxLatin: 165,
    target: /[A-Za-zÀ-ÿ]/g, forbidden: /[\uAC00-\uD7A3\u3040-\u30FF\u4E00-\u9FFF]/,
  },
  fr: {
    minLen: 24, maxLen: 165, minTargetChars: 16, maxLatin: 165,
    target: /[A-Za-zÀ-ÿ]/g, forbidden: /[\uAC00-\uD7A3\u3040-\u30FF\u4E00-\u9FFF]/,
  },
  de: {
    minLen: 24, maxLen: 165, minTargetChars: 16, maxLatin: 165,
    target: /[A-Za-zÀ-ÿ]/g, forbidden: /[\uAC00-\uD7A3\u3040-\u30FF\u4E00-\u9FFF]/,
  },
};

const BLOCKED_PATTERNS = {
  ko: /(사망|숨져|숨진|시신|살인|살해|폭행|성폭행|성추행|성범죄|구속|체포|경찰|검찰|수사|기소|재판|징역|실형|고소|고발|피소|선고|화재|폭발|추락|참사|사고|지진|실종|학대|마약|도박|사기|피해자|용의자|부검|투신|극단적|대통령|국회|여당|야당|민주당|국민의힘|탄핵|대권|총선|대선|장관|의원|특검|계엄|정치|북한|미사일|전쟁|공습|폭격|테러|타결\s*불발|파업|사단|부대|동거|불륜|이혼|폭로|폭락|눈물|음주운전|빚더미|부작용|두드러기|특종세상|별별TV|앵커리포트|전남편|전처|결별|파경|열애설)/i,
  en: /(death|dead|killed|murder|shooting|arrested|police|prosecutor|lawsuit|prison|crash|earthquake|war|missile|terror|trump|biden|president|congress|senate|election|divorce|scandal|overdose|suicide)/i,
  ja: /(死亡|死去|殺害|逮捕|警察|検察|裁判|刑務所|事故|火災|地震|戦争|ミサイル|テロ|大統領|国会|選挙|離婚|スキャンダル|自殺|不正|汚職|贈収賄|不祥事)/i,
  zh: /(死亡|杀害|逮捕|警察|检察|法院|判刑|事故|火灾|地震|战争|导弹|恐怖|总统|国会|选举|离婚|丑闻|自杀|腐败|贪污)/i,
  es: /(muerte|asesinato|detenido|policía|fiscal|juicio|cárcel|accidente|terremoto|guerra|misil|terrorismo|presidente|congreso|elecciones|divorcio|escándalo|suicidio)/i,
  fr: /(mort|meurtre|arrestation|police|procureur|procès|prison|accident|tremblement de terre|guerre|missile|terrorisme|président|congrès|élections|divorce|scandale|suicide)/i,
  de: /(Tod|Mord|verhaftet|Polizei|Staatsanwalt|Gericht|Gefängnis|Unfall|Erdbeben|Krieg|Rakete|Terror|Präsident|Kongress|Wahlen|Scheidung|Skandal|Selbstmord)/i,
};

const NEWS_TOPICS = ['ENTERTAINMENT', 'TECHNOLOGY'];

/** Google News RSS 검색 URL. */
function newsSearchUrl(query, locale) {
  const params = {
    en: 'hl=en-US&gl=US&ceid=US:en',
    ko: 'hl=ko&gl=KR&ceid=KR:ko',
    ja: 'hl=ja&gl=JP&ceid=JP:ja',
    zh: 'hl=zh-CN&gl=CN&ceid=CN:zh-Hans',
    es: 'hl=es&gl=ES&ceid=ES:es',
    fr: 'hl=fr&gl=FR&ceid=FR:fr',
    de: 'hl=de&gl=DE&ceid=DE:de',
  }[locale];
  return `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&${params}`;
}

/** Google News RSS 피드 URL. */
function newsFeedUrl(topic, locale) {
  const params = {
    en: 'hl=en-US&gl=US&ceid=US:en',
    ko: 'hl=ko&gl=KR&ceid=KR:ko',
    ja: 'hl=ja&gl=JP&ceid=JP:ja',
    zh: 'hl=zh-CN&gl=CN&ceid=CN:zh-Hans',
    es: 'hl=es&gl=ES&ceid=ES:es',
    fr: 'hl=fr&gl=FR&ceid=FR:fr',
    de: 'hl=de&gl=DE&ceid=DE:de',
  }[locale];
  return `https://news.google.com/rss/headlines/section/topic/${topic}?${params}`;
}

/** 언론사 접두·접미 정리. */
function makeTitleCleanup(leaders) {
  return (raw) =>
    String(raw ?? '')
      .trim()
      .replace(/^\[[^\]]{1,14}\]\s*/g, '')
      .replace(/^【[^】]{1,14}】\s*/g, '')
      .replace(leaders, '')
      .replace(/(?:\s*[\[【][^\]】]{1,14}[\]】])+\s*$/g, '')
      .replace(/\s+-\s+[^-]{1,24}$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
}

/** 결정론적 대본 템플릿 (게이트웨이 미설정 시). */
const TEMPLATES = {
  ko: [
    (k) => `오늘 '${k}' 이야기 꺼냈는데 다들 어떻게 생각해?`,
    (k) => `그 말 듣고 기분이 좋았어. 나도 궁금했거든 ${k} 진짜 어떨까?`,
    (k) => `일단 팩트부터 보자 ${k} 관련해서 확인된 건 뭐가 있을까?`,
    (k) => `나는 좀 다르게 보고 있어 ${k} 생각보다 재밌지 않아?`,
    (k) => `그건 나도 공감해 근데 ${k} 하려면 준비가 더 필요할 것 같아`,
    (k) => `진짜? 나는 반대 ${k} 이렇게까지 좋은 건가 싶더라`,
    (k) => `천천히 이야기하자 ${k} 급하게 결정 안 해도 괜찮아`,
    (k) => `에너지 아끼자 ${k} 짧게 말하면 나는 찬성이야`,
    (k) => `내가 직접 해봤는데 ${k} 생각보다 어렵지 않았어`,
    (k) => `다들 의견이 달라서 더 재밌었어 ${k} 오늘 수다 좋았어`,
  ],
  en: [
    (k) => `Hey everyone, I just saw something about ${k}. What do you all think?`,
    (k) => `That is really interesting. I have been wondering about ${k} too!`,
    (k) => `Let us stick to the facts first. What do we actually know about ${k}?`,
    (k) => `I see it a little differently. ${k} seems way more fun than people say.`,
    (k) => `I agree with that, but trying ${k} might take a bit more preparation.`,
    (k) => `Really? I disagree. I am not sure ${k} is actually that great.`,
    (k) => `Let us slow down a bit. There is no rush to decide on ${k}.`,
    (k) => `Keep it simple. My short take on ${k} is that I am in!`,
    (k) => `I tried it myself and ${k} was not nearly as hard as I expected.`,
    (k) => `We all see it differently, and that is what makes ${k} fun. Great chat!`,
  ],
  ja: [
    (k) => `ねえみんな、${k}の話を聞いたんだけどどう思う？`,
    (k) => `それすごく面白いね。私も${k}のことが気になってたんだ。`,
    (k) => `まず事実から確認しよう。${k}について何が分かってる？`,
    (k) => `ちょっと違う見方なんだけど、${k}はもっと楽しいと思うよ。`,
    (k) => `それには同意なんだけど、${k}には準備がもう少し要りそう。`,
    (k) => `本当に？私は反対かな。${k}がそこまでいいとは思えないな。`,
    (k) => `少しゆっくり話そう。${k}を急いで決めなくても大丈夫。`,
    (k) => `簡潔に言うと、${k}については私は賛成だよ。`,
    (k) => `自分でやってみたら、${k}は思ってたより簡単だったよ。`,
    (k) => `意見が違うからこそ${k}は面白いね。今日も楽しかった！`,
  ],
  zh: [
    (k) => `大家快看，我刚看到关于${k}的消息，你们觉得怎么样？`,
    (k) => `这个挺有意思的，我也一直在好奇${k}到底是什么样的。`,
    (k) => `咱们先确认事实吧，关于${k}现在到底知道些什么？`,
    (k) => `我的看法有点不一样，我觉得${k}其实比大家说的更有意思。`,
    (k) => `这点我同意，不过想尝试${k}可能还得再准备一下。`,
    (k) => `真的吗？我倒觉得${k}没有那么好。`,
    (k) => `咱们慢一点聊，${k}不用急着下结论。`,
    (k) => `简单说吧，关于${k}我是赞成的。`,
    (k) => `我自己试过之后发现，${k}其实没有想象中那么难。`,
    (k) => `正因为想法不同，${k}才更有意思。今天聊得很开心！`,
  ],
  es: [
    (k) => `Oigan, acabo de ver algo sobre ${k}. ¿Qué les parece?`,
    (k) => `Qué interesante. Yo también tenía curiosidad sobre ${k}.`,
    (k) => `Primero los hechos. ¿Qué sabemos realmente de ${k}?`,
    (k) => `Lo veo un poco distinto. ${k} me parece más divertido de lo que dicen.`,
    (k) => `Estoy de acuerdo, pero probar ${k} quizá requiera más preparación.`,
    (k) => `¿En serio? Yo no estoy tan de acuerdo con ${k}.`,
    (k) => `Vamos con calma. No hay prisa por decidir sobre ${k}.`,
    (k) => `En corto: estoy a favor de ${k}.`,
    (k) => `Lo probé yo mismo y ${k} fue mucho más fácil de lo esperado.`,
    (k) => `Justo por pensar distinto, ${k} es más divertido. ¡Qué buen chat!`,
  ],
  fr: [
    (k) => `Hé tout le monde, j'ai vu un truc sur ${k}. Qu'en pensez-vous ?`,
    (k) => `C'est vraiment intéressant. Je me demandais justement ce qu'était ${k}.`,
    (k) => `D'abord les faits. Que sait-on vraiment de ${k} ?`,
    (k) => `Je le vois un peu autrement. ${k} me semble plus amusant qu'on ne le dit.`,
    (k) => `Je suis d'accord, mais essayer ${k} demanderait plus de préparation.`,
    (k) => `Vraiment ? Je ne suis pas certain que ${k} soit aussi bien que ça.`,
    (k) => `Prenons notre temps. Pas besoin de décider pour ${k} tout de suite.`,
    (k) => `En bref, je suis pour ${k}.`,
    (k) => `Je l'ai essayé moi-même et ${k} était bien plus simple que prévu.`,
    (k) => `C'est justement parce qu'on pense différemment que ${k} est amusant. Belle discussion !`,
  ],
  de: [
    (k) => `Leute, ich hab gerade was über ${k} gesehen. Was denkt ihr?`,
    (k) => `Das ist echt interessant. Ich hab mich auch schon für ${k} interessiert.`,
    (k) => `Zuerst die Fakten. Was wissen wir eigentlich über ${k}?`,
    (k) => `Ich seh das etwas anders. ${k} scheint mir viel spaßiger zu sein.`,
    (k) => `Da stimme ich zu, aber ${k} auszuprobieren braucht mehr Vorbereitung.`,
    (k) => `Ehrlich? Ich bin dagegen. So toll ist ${k} nun auch wieder nicht.`,
    (k) => `Lass uns langsam angehen. Bei ${k} müssen wir uns nicht sofort entscheiden.`,
    (k) => `Kurz gesagt: Ich bin für ${k}.`,
    (k) => `Ich hab's selbst probiert und ${k} war viel leichter als gedacht.`,
    (k) => `Gerade weil wir verschiedener Meinung sind, ist ${k} spaßig. Schönes Gespräch!`,
  ],
};

/** 로케일별 메타데이터. */
export const LOCALES = {
  en: {
    feeds: [
      { kind: 'google-trends', url: 'https://trends.google.com/trending/rss?geo=US' },
      { kind: 'google-news', url: newsFeedUrl('ENTERTAINMENT', 'en') },
      { kind: 'google-news', url: newsFeedUrl('TECHNOLOGY', 'en') },
    ],
    searchUrl: (q) => newsSearchUrl(q, 'en'),
    defaultCount: 3,
    blockedPattern: BLOCKED_PATTERNS.en,
    titleCleanup: makeTitleCleanup(/^(breaking|just in|exclusive|update)\s*[:：]?\s*/i),
    scriptRules: SCRIPT_RULES.en,
    sourceLabel: 'Google News',
    limitationText: 'This is based on headlines only, so the full article may differ.',
    prompt: {
      language: 'English',
      styleHint: 'a friendly, curious little personality with its own way of seeing things',
      banter: '100% natural, casual English banter. No markdown, quotes, emoji, code blocks, JSON or explanations.',
      structure: 'Intro (1-3) → background/evidence (4-8) → pushback/other views (9-14) → wrap-up (15-18).',
      lineRule: 'Each LINE is 24-165 English characters. React to the previous line and add something new.',
    },
    fallbackTopic: (k, h) => `${h}. What do you think about ${k}?`,
    fallbackBackground: (c, t) => `${c} Based on the headlines below, let us talk about ${t}.`,
    fallbackSummary: (k) => `We all see '${k}' differently, and that is what made it fun. Great chat!`,
    templates: TEMPLATES.en,
    fallbackCandidates: [
      { keyword: 'coffee shop trends', headline: 'Specialty coffee lines are back at local cafes', context: 'More people are lining up for limited seasonal drinks' },
      { keyword: 'short-form videos', headline: 'Short videos are changing how people spend their evenings', context: 'Quick clips keep getting recommended by algorithms' },
      { keyword: 'AI assistants', headline: 'More people let AI plan their schedule and meals', context: 'Personal tools are spreading into everyday life' },
      { keyword: 'night running club', headline: 'Group runs after sunset are becoming popular', context: 'Sharing records with friends keeps people going' },
    ],
  },
  ko: {
    feeds: [
      { kind: 'google-trends', url: 'https://trends.google.com/trending/rss?geo=KR' },
      { kind: 'google-news', url: newsFeedUrl('ENTERTAINMENT', 'ko') },
      { kind: 'google-news', url: newsFeedUrl('TECHNOLOGY', 'ko') },
    ],
    searchUrl: (q) => newsSearchUrl(q, 'ko'),
    defaultCount: 3,
    blockedPattern: BLOCKED_PATTERNS.ko,
    titleCleanup: makeTitleCleanup(/^(단독|속보|긴급|영상|포토|인터뷰|종합)\s*[:：]?\s*/g),
    scriptRules: SCRIPT_RULES.ko,
    sourceLabel: 'Google News 검색',
    limitationText: '헤드라인 수준의 정보라 본문 확인이 필요해요.',
    prompt: {
      language: '한국어',
      styleHint: '각자 성향에 맞는 다정하고 호기심 많은 아기 동물',
      banter: '100% 한국어 반말만 쓴다. 마크다운·따옴표·이모지·코드블록·JSON·설명은 절대 쓰지 마라.',
      structure: '도입(1~3턴) → 근거·배경 짚기(4~8턴) → 반박·다른 시각(9~14턴) → 마무리·정리(15~18턴).',
      lineRule: '각 LINE 대사는 16~110자 한국어 반말. 앞 발언을 받아치고 새 내용을 하나 더해라.',
    },
    fallbackTopic: (k, h) => `${h}. ${k} 이야기 어떻게 생각해?`,
    fallbackBackground: (c, t) => `${c}. 아래 보도 내용을 바탕으로 함께 이야기해보자.`,
    fallbackSummary: (k) => `오늘 '${k}' 이야기 다들 재밌게 들었어. 다음에도 같이 수다하자.`,
    templates: TEMPLATES.ko,
    fallbackCandidates: [
      { keyword: '겨울 간식', headline: '동네 노점 붕어빵 지도 앱이 다시 인기야', context: '날씨가 추워지면서 노점 위치 공유가 활발해졌대' },
      { keyword: '러닝 크루', headline: '밤공기 마시며 여럿이 같이 뛰는 러닝 모임이 유행이래', context: '혼자보다 함께 기록을 공유하는 문화가 자리 잡았대' },
      { keyword: 'AI 비서', headline: '일정 정리부터 메뉴 추천까지 AI한테 맡기는 사람이 늘었대', context: '개인 맞춤형 도구가 일상 전반으로 번지고 있대' },
      { keyword: 'OTT 정주행', headline: '새 시즌 공개되자마자 밤새 정주행하는 사람이 많대', context: '전편 동시 공개 작품이 늘며 몰아보기 수요가 커졌대' },
    ],
  },
  ja: {
    feeds: [
      { kind: 'google-trends', url: 'https://trends.google.com/trending/rss?geo=JP' },
      { kind: 'google-news', url: newsFeedUrl('ENTERTAINMENT', 'ja') },
      { kind: 'google-news', url: newsFeedUrl('TECHNOLOGY', 'ja') },
    ],
    searchUrl: (q) => newsSearchUrl(q, 'ja'),
    defaultCount: 2,
    blockedPattern: BLOCKED_PATTERNS.ja,
    titleCleanup: makeTitleCleanup(/^(速報|独占|緊急|独自)\s*[:：]?\s*/g),
    scriptRules: SCRIPT_RULES.ja,
    sourceLabel: 'Google ニュース',
    limitationText: '見出しのみの情報なので本文とは異なることがあります。',
    prompt: {
      language: '日本語',
      styleHint: 'それぞれの個性を持つ、仲良しで好奇心旺盛な小さな動物',
      banter: '100%自然な日本語のタメ口で話す。マークダウン・引用・絵文字・コードブロック・JSON・説明は絶対に書かない。',
      structure: '導入(1~3) → 根拠・背景(4~8) → 反論・別の見方(9~14) → まとめ(15~18)。',
      lineRule: '各LINEは14~110文字の日本語。前の発言を受けて新しい内容を一つ足す。',
    },
    fallbackTopic: (k, h) => `${h}。${k}についてどう思う？`,
    fallbackBackground: (c, t) => `${c}。以下の報道を元に${t}について話そう。`,
    fallbackSummary: (k) => `みんな考えが違うからこそ${k}は面白かったね。今日も楽しかった！`,
    templates: TEMPLATES.ja,
    fallbackCandidates: [
      { keyword: '冬のスイーツ', headline: '季節限定のスイーツが店に並ぶ', context: '寒くなると限定メニューの行列が復活する' },
      { keyword: '夜ランニング', headline: '夜にみんなで走るランニング仲間が人気', context: '記録を共有する文化が広がっている' },
      { keyword: 'AIアシスタント', headline: '予定や献立をAIに任せる人が増えている', context: '便利な道具が日常に広がっている' },
      { keyword: '動画見逃し', headline: '週末にドラマを一気見する人が多い', context: '全話同時公開が増えてまとめ見が人気' },
    ],
  },
  zh: {
    // geo=CN 的 Google Trends RSS 常为空，改用 Google News zh-Hans 三个频道
    feeds: [
      { kind: 'google-news', url: newsFeedUrl('TECHNOLOGY', 'zh') },
      { kind: 'google-news', url: newsFeedUrl('ENTERTAINMENT', 'zh') },
      { kind: 'google-news', url: 'https://news.google.com/rss/headlines/section/topic/SCIENCE?hl=zh-CN&gl=CN&ceid=CN:zh-Hans' },
    ],
    searchUrl: (q) => newsSearchUrl(q, 'zh'),
    defaultCount: 2,
    blockedPattern: BLOCKED_PATTERNS.zh,
    titleCleanup: makeTitleCleanup(/^(独家|快讯|紧急|视频)\s*[:：]?\s*/g),
    scriptRules: SCRIPT_RULES.zh,
    sourceLabel: 'Google 新闻',
    limitationText: '内容基于标题，正文可能有所不同。',
    prompt: {
      language: '简体中文',
      styleHint: '各有性格、友好又充满好奇心的小动物',
      banter: '100%自然轻松的简体中文口语。不要markdown、引号、表情、代码块、JSON或任何解释。',
      structure: '开场(1~3) → 背景与依据(4~8) → 反驳与其他视角(9~14) → 收尾(15~18)。',
      lineRule: '每条LINE为12~100个中文字，要接住上一句并补充新内容。',
    },
    fallbackTopic: (k, h) => `${h}。关于${k}你怎么看？`,
    fallbackBackground: (c, t) => `${c}。我们根据下面的报道聊聊${t}。`,
    fallbackSummary: (k) => `大家对'${k}'看法不同才有意思。今天就聊到这吧！`,
    templates: TEMPLATES.zh,
    fallbackCandidates: [
      { keyword: '冬季甜品', headline: '街角甜品店又排起限定新品的长队', context: '天气转冷后限菜单更受欢迎了' },
      { keyword: '夜跑团', headline: '下班后一起夜跑的小团体越来越火', context: '大家喜欢一起分享运动记录' },
      { keyword: 'AI助手', headline: '把日程和点菜都交给AI的人变多了', context: '个性化工具正在走进日常生活' },
      { keyword: '追剧', headline: '周末一口气追完整季的人很多', context: '一次性放出的剧集让刷剧更方便' },
    ],
  },
  es: {
    feeds: [
      { kind: 'google-trends', url: 'https://trends.google.com/trending/rss?geo=ES' },
      { kind: 'google-news', url: newsFeedUrl('ENTERTAINMENT', 'es') },
      { kind: 'google-news', url: newsFeedUrl('TECHNOLOGY', 'es') },
    ],
    searchUrl: (q) => newsSearchUrl(q, 'es'),
    defaultCount: 2,
    blockedPattern: BLOCKED_PATTERNS.es,
    titleCleanup: makeTitleCleanup(/^(exclusiva|última hora|urgente|en directo)\s*[:：]?\s*/i),
    scriptRules: SCRIPT_RULES.es,
    sourceLabel: 'Google News',
    limitationText: 'Solo hay titulares, así que el artículo completo puede diferir.',
    prompt: {
      language: 'Spanish',
      styleHint: 'una personalidad amable y curiosa, con su propia forma de ver las cosas',
      banter: '100% natural Spanish banter, tuteando. No markdown, quotes, emoji, code blocks, JSON or explanations.',
      structure: 'Intro (1-3) → background/evidence (4-8) → pushback/other views (9-14) → wrap-up (15-18).',
      lineRule: 'Each LINE is 24-165 Spanish characters. React to the previous line and add something new.',
    },
    fallbackTopic: (k, h) => `${h}. ¿Qué os parece ${k}?`,
    fallbackBackground: (c, t) => `${c}. Hablemos de ${t} con las noticias de abajo.`,
    fallbackSummary: (k) => `Nos gusta ${k} por pensar distinto. ¡Qué buen rato!`,
    templates: TEMPLATES.es,
    fallbackCandidates: [
      { keyword: 'cafés de especialidad', headline: 'Los cafés de especialidad vuelven a llenarse por la mañana', context: 'Cada vez más gente busca bebidas de temporada' },
      { keyword: 'clubes de running', headline: 'Correr en grupo por la noche se pone de moda', context: 'Compartir récords motiva a seguir' },
      { keyword: 'asistentes de IA', headline: 'Más personas dejan que la IA organice su agenda', context: 'Las herramientas personales llegan a la vida diaria' },
      { keyword: 'maratón de series', headline: 'Muchos ven una temporada completa en un fin de semana', context: 'Los estrenos simultáneos facilitan ver todo seguido' },
    ],
  },
  fr: {
    feeds: [
      { kind: 'google-trends', url: 'https://trends.google.com/trending/rss?geo=FR' },
      { kind: 'google-news', url: newsFeedUrl('ENTERTAINMENT', 'fr') },
      { kind: 'google-news', url: newsFeedUrl('TECHNOLOGY', 'fr') },
    ],
    searchUrl: (q) => newsSearchUrl(q, 'fr'),
    defaultCount: 2,
    blockedPattern: BLOCKED_PATTERNS.fr,
    titleCleanup: makeTitleCleanup(/^(exclusivité|urgent| Flash|info)\s*[:：]?\s*/i),
    scriptRules: SCRIPT_RULES.fr,
    sourceLabel: 'Google News',
    limitationText: 'Basé sur les titres seulement, l’article complet peut différer.',
    prompt: {
      language: 'French',
      styleHint: 'une petite personnalité curieuse et sympa, avec sa façon de voir les choses',
      banter: '100% natural French banter, en tutoyant. No markdown, quotes, emoji, code blocks, JSON or explanations.',
      structure: 'Intro (1-3) → background/evidence (4-8) → pushback/other views (9-14) → wrap-up (15-18).',
      lineRule: 'Each LINE is 24-165 French characters. React to the previous line and add something new.',
    },
    fallbackTopic: (k, h) => `${h}. Qu’en pensez-vous de ${k} ?`,
    fallbackBackground: (c, t) => `${c}. Parlons de ${t} avec les articles ci-dessous.`,
    fallbackSummary: (k) => `${k} est plus amusant quand on pense différemment. Belle discussion !`,
    templates: TEMPLATES.fr,
    fallbackCandidates: [
      { keyword: 'cafés de spécialité', headline: 'Les cafés de spécialité font à nouveau la queue le matin', context: 'Les boissons de saison attirent de plus en plus de monde' },
      { keyword: 'clubs de course', headline: 'Courir ensemble le soir devient à la mode', context: 'Partager ses performances motive à continuer' },
      { keyword: 'assistants IA', headline: 'De plus en plus de gens confient leur agenda à l’IA', context: 'Les outils personnels entrent dans la vie quotidienne' },
      { keyword: 'marathon de séries', headline: 'Beaucoup regardent une saison entière le week-end', context: 'Les sorties simultanées rendent le binge plus facile' },
    ],
  },
  de: {
    feeds: [
      { kind: 'google-trends', url: 'https://trends.google.com/trending/rss?geo=DE' },
      { kind: 'google-news', url: newsFeedUrl('ENTERTAINMENT', 'de') },
      { kind: 'google-news', url: newsFeedUrl('TECHNOLOGY', 'de') },
    ],
    searchUrl: (q) => newsSearchUrl(q, 'de'),
    defaultCount: 2,
    blockedPattern: BLOCKED_PATTERNS.de,
    titleCleanup: makeTitleCleanup(/^(exklusiv|eilmeldung|dringend|live)\s*[:：]?\s*/i),
    scriptRules: SCRIPT_RULES.de,
    sourceLabel: 'Google News',
    limitationText: 'Nur basierend auf Überschriften, der Artikel kann abweichen.',
    prompt: {
      language: 'German',
      styleHint: 'eine freundliche, neugierige kleine Persönlichkeit mit eigener Sichtweise',
      banter: '100% natural German banter, mit Duzen. No markdown, quotes, emoji, code blocks, JSON or explanations.',
      structure: 'Intro (1-3) → background/evidence (4-8) → pushback/other views (9-14) → wrap-up (15-18).',
      lineRule: 'Each LINE is 24-165 German characters. React to the previous line and add something new.',
    },
    fallbackTopic: (k, h) => `${h}. Was denkt ihr über ${k}?`,
    fallbackBackground: (c, t) => `${c}. Lass uns über ${t} anhand der Meldungen sprechen.`,
    fallbackSummary: (k) => `${k} ist gerade weil wir verschiedener Meinung sind spaßig. Schönes Gespräch!`,
    templates: TEMPLATES.de,
    fallbackCandidates: [
      { keyword: 'Spezialitätencafés', headline: 'Spezialitätencafés haben morgens wieder lange Schlangen', context: 'Saisonale Getränke ziehen immer mehr Leute an' },
      { keyword: 'Laufclubs', headline: 'Gemeinsam abends laufen wird immer beliebter', context: 'Geteilte Records motivieren zum Weitermachen' },
      { keyword: 'KI-Assistenten', headline: 'Immer mehr Leute lassen die KI ihren Terminplan organisieren', context: 'Persönliche Tools kommen im Alltag an' },
      { keyword: 'Serien-Marathon', headline: 'Viele schauen am Wochenende eine ganze Staffel', context: 'Gleichzeitige Veröffentlichung erleichtert das Durchschauen' },
    ],
  },
};

/** 문자열을 로케일 안전하게 자른다. */
export function sliceForLocale(text, max, locale) {
  const limit = LOCALES[locale]?.scriptRules.maxLen ?? max;
  return String(text ?? '').slice(0, Math.min(max, limit));
}
