import type { AnimalEpisode } from '../services/animalEpisodeService.ts';

/**
 * Supabase 미설정(로컬 개발) 또는 네트워크 장애 시 즉시 재생할 완성 에피소드 3편.
 * 각 편은 14턴 내외이며 16종 동물이 고루 등장한다. 브라우저 LLM 호출은 0회다.
 */
export const SEED_EPISODES: AnimalEpisode[] = [
  {
    id: 'seed-ko-bungeoppang-map',
    locale: 'ko',
    keyword: '붕어빵 지도 앱',
    topic: '동네 노점 붕어빵 지도 앱이 다시 인기래. 팥이 최고야 슈크림이 최고야?',
    context: '추워지면서 노점 위치 공유 앱과 취향 논쟁이 함께 늘었대',
    briefing: {
      background:
        '겨울철 동네 노점 위치를 공유하는 앱이 다시 화제다. 붕어빵은 팥과 슈크림 취향으로 늘 갈리는데, 지도 앱이 생기면서 가성비와 맛을 비교하는 이야기도 함께 늘었다.',
      facts: [
        { claim: '겨울 간식 지도 앱으로 노점 위치를 찾는 사람이 늘었대', source: 'Google News 검색' },
        { claim: '팥과 슈크림 취향 논쟁이 매년 반복되며', source: 'Google News 검색' },
        { claim: '한정 메뉴와 가성비를 함께 따지는 소비 흐름이래', source: 'Google News 검색' },
      ],
      questions: ['팥이야 슈크림이야?', '지도 앱이 없으면 어떻게 찾을까?'],
      limitation: '헤드라인 수준의 정보라 본문 확인이 필요해요.',
    },
    lines: [
      { speaker: 'penguin', text: '오늘 동네 노점에서 붕어빵 지도 앱을 알려줬어. 팥이랑 슈크림 중에 뭐가 제일 좋아?' },
      { speaker: 'cat', text: '일단 지도 앱은 편하지만 가격은 직접 확인해야지. 나는 팥이 기본이라고 생각해.' },
      { speaker: 'dog', text: '와 나 팥 좋아해! 근데 슈크림도 진짜 맛있잖아. 같이 사서 나눠 먹자!' },
      { speaker: 'fox', text: '그렇게 또 사 먹으면 다음 달에 후회할걸? 취향도 중요하지만 지갑도 좀 보자.' },
      { speaker: 'rabbit', text: '나는 슈크림파! 바삭하고 달콤해서 겨울에 딱이야. 다들 팥만 고집하면 섭섭해~' },
      { speaker: 'bear', text: '음~ 따뜻한 붕어빵 하나 들고 천천히 걷는 게 제일 좋아. 어떤 게 있어도 다 맛있어.' },
      { speaker: 'squirrel', text: '가성비로 보면 팥이 더 크고 저렴하던데? 지도 앱에 리뷰도 다 나와 있더라.' },
      { speaker: 'koala', text: '에너지 아끼자. 그냥 가까운 데서 하나 사면 끝이야. 고민하는 게 더 힘들어.' },
      { speaker: 'owl', text: '정리하면 쟁점은 취향이냐 가성비냐 하는 거네. 결국 정답은 없어 보이는데?' },
      { speaker: 'raccoon', text: '내가 직접 여러 집 돌아보면 알지! 오늘 저녁에 지도 보고 투어 해볼까?' },
      { speaker: 'polar-bear', text: '차분히 말하면 팥은 오래 사랑받아. 전통이니까. 슈크림은 새 바람 같은 거지.' },
      { speaker: 'deer', text: '나는 조용히 구경만 할게. 근데 냄새가 다 좋아서 고민되네.' },
      { speaker: 'hedgehog', text: '한 가지만 따지면 하나만 사자. 여러 개 사면 아까워지니까 조심해야 해.' },
      { speaker: 'elephant', text: '예전엔 팥만 있었는데 요즘은 종류가 정말 많아. 다들 잘 선택하길 응원할게.' },
      { speaker: 'frog', text: '개굴! 나는 다 좋아! 뭐가 문제야? 같이 먹으면 제일 맛있어!' },
    ],
    summaryLine: '다들 의견이 다르니까 더 재밌었어. 붕어빵은 팥이든 슈크림이든 사랑이야.',
    createdAt: '2026-11-30T08:15:00.000Z',
  },
  {
    id: 'seed-ko-running-crew',
    locale: 'ko',
    keyword: '러닝 크루',
    topic: '밤공기 마시며 여럿이 같이 뛰는 러닝 크루가 유행한대. 추운 날 다 같이 달릴래?',
    context: '혼자 운동하기보다 함께 기록을 공유하는 문화가 자리 잡았대',
    briefing: {
      background:
        '여럿이 모여 함께 달리는 러닝 크루가 꾸준히 인기다. 혼자서 시작하기 어려운 운동을 함께 기록하고 응원하는 방식이 퍼지면서, 날씨가 추워져도 꾸준히 나가는 모임이 늘었다.',
      facts: [
        { claim: '러닝 모임 기록 공유가 꾸준히 늘고 있대', source: 'Google News 검색' },
        { claim: '함께 뛰면 혼자보다 오래 지속한다는 이야기가 있대', source: 'Google News 검색' },
        { claim: '겨울철 실내 대체 모임도 함께 생기고 있대', source: 'Google News 검색' },
      ],
      questions: ['추운 날 같이 달릴래?', '혼자 뛰는 게 좋아 함께 뛰는 게 좋을까?'],
      limitation: '헤드라인 수준의 정보라 본문 확인이 필요해요.',
    },
    lines: [
      { speaker: 'penguin', text: '요즘 밤에 같이 뛰는 러닝 크루가 유행한대. 나도 끼어 보고 싶은데 다들 어때?' },
      { speaker: 'dog', text: '나 완전 좋아! 뛰는 거 제일 신나! 다 같이 달리면 더 재밌을 것 같아!' },
      { speaker: 'cat', text: '좋긴 한데 준비 없이 나가면 감기 걸리기 쉬워. 워밍업부터 챙기자.' },
      { speaker: 'rabbit', text: '요즘 다들 기록 앱으로 얼마나 뛰었는지 자랑하더라. 나도 해보고 싶어~' },
      { speaker: 'bear', text: '음~ 따뜻하게 입고 천천히 뛰는 게 좋아. 빨리보다 오래 가는 게 중요하지.' },
      { speaker: 'fox', text: '그렇게 좋아하면서도 다음 날 다리 아파서 안 나오는 거 아냐? 현실적으로 보자.' },
      { speaker: 'squirrel', text: '준비물부터 따지자. 따뜻한 옷이랑 물, 반사 조끼 있으면 더 안전하대.' },
      { speaker: 'koala', text: '에너지 아끼자. 짧게 한 바퀴만 뛰고 따뜻한 차 마시는 게 더 좋겠어.' },
      { speaker: 'owl', text: '정리하면 꾸준함이 제일 중요하네. 같이 뛰면 그게 더 쉬워지는 거지.' },
      { speaker: 'raccoon', text: '말만 하지 말고 오늘 바로 나가보자! 내가 코스 찾아볼게.' },
      { speaker: 'polar-bear', text: '차분히 보면 혼자 뛰는 시간도 필요하고 같이 뛰는 시간도 필요해.' },
      { speaker: 'deer', text: '저기 공원 쪽에 사람들이 모이네. 나는 살짝 구경만 할게.' },
      { speaker: 'hedgehog', text: '한 가지만 조심하자. 어두운 데서는 차 조심해야 해. 안전이 제일이야.' },
      { speaker: 'elephant', text: '예전엔 운동을 혼자 했는데 요즘은 다 같이 하는 게 더 오래 가더라. 좋아.' },
      { speaker: 'frog', text: '개굴! 나도 뛰자! 추워도 금방 따뜻해질 거야! 다 같이 출발!' },
    ],
    summaryLine: '뛰는 방식은 달라도 다 같이 오래 가는 게 제일 중요하겠어. 오늘 수다 좋았어!',
    createdAt: '2026-11-30T12:15:00.000Z',
  },
  {
    id: 'seed-ko-ai-assistant',
    locale: 'ko',
    keyword: 'AI 비서',
    topic: '일정 정리부터 메뉴 추천까지 AI한테 다 맡기는 사람이 늘었대. 전부 맡기면 편할까?',
    context: '개인 맞춤형 AI 도구가 일상 업무와 생활 전반으로 번지고 있대',
    briefing: {
      background:
        'AI 비서가 일정 관리와 메뉴 추천 같은 일상 업무까지 이어지고 있다. 편리함이 커지는 만큼, 어디까지 맡기는 게 좋은지에 대한 이야기도 함께 늘고 있다.',
      facts: [
        { claim: '개인 맞춤형 AI 도구 사용이 일상으로 번지고 있대', source: 'Google News 검색' },
        { claim: '일정과 메모 정리를 AI에게 맡기는 사람이 늘었대', source: 'Google News 검색' },
        { claim: '확인 없이 믿으면 실수할 수 있다는 조언도 있대', source: 'Google News 검색' },
      ],
      questions: ['어디까지 맡기는 게 좋을까?', 'AI 추천을 그대로 믿어도 될까?'],
      limitation: '헤드라인 수준의 정보라 본문 확인이 필요해요.',
    },
    lines: [
      { speaker: 'penguin', text: '요즘 일정 정리부터 메뉴 추천까지 AI한테 다 맡기는 사람이 많대. 편할 것 같아?' },
      { speaker: 'cat', text: '편하긴 한데 근거를 확인해야지. 추천을 그대로 믿으면 이상한 결과 나올 수도 있어.' },
      { speaker: 'dog', text: '와 좋아! 다 맡기면 내가 할 일이 없어지는 거야? 그럼 신나지!' },
      { speaker: 'fox', text: '그렇게 다 맡기면 정작 내 취향은 어떻게 알아? 편하지만 조심해야 하는 거 아냐?' },
      { speaker: 'rabbit', text: '나는 메뉴 추천 제일 좋아해. 고민 없이 바로 정해주니까 시간 아끼더라~' },
      { speaker: 'bear', text: '음~ 천천히 생각해도 되는 건 맡기고, 중요한 건 내가 정하는 게 좋겠어.' },
      { speaker: 'squirrel', text: '가성비로 보면 무료 도구부터 써보고 필요한 거만 골라도 충분할 것 같아.' },
      { speaker: 'koala', text: '에너지 아끼자. 저장할 일정만 쓱 넣고 끝내는 게 제일 편해.' },
      { speaker: 'owl', text: '정리하면 도구는 도구일 뿐이야. 최종 결정은 결국 사람이 해야 하지.' },
      { speaker: 'raccoon', text: '일단 내가 직접 써보자! 오늘 저녁 메뉴부터 추천받아 볼게.' },
      { speaker: 'polar-bear', text: '오래 보면 기억해두는 도구일 뿐이야. 너무 의지하면 내 생각이 줄어들지도 몰라.' },
      { speaker: 'deer', text: '나는 살짝 구경만 할게. 신기하지만 무서운 부분도 있네.' },
      { speaker: 'hedgehog', text: '한 가지만 조심하자. 개인 정보는 함부로 넣지 말아야 해. 그게 제일 중요해.' },
      { speaker: 'elephant', text: '예전엔 메모장이었는데 요즘은 다 기억해주더라. 그래도 내가 다시 보는 게 좋겠어.' },
      { speaker: 'frog', text: '개굴! 추천 메뉴 아무거나 다 좋아! 근데 내가 골랐다고 하고 싶어!' },
    ],
    summaryLine: '맡겨도 좋지만 마지막 선택은 내가 하는 게 좋겠어. 오늘 이야기 재밌었어!',
    createdAt: '2026-11-30T18:15:00.000Z',
  },
];

const EN_EPISODES: AnimalEpisode[] = [
  {
    id: 'seed-en-coffee',
    locale: 'en',
    keyword: 'coffee shop trends',
    topic: 'Specialty coffee shops have long lines again. Are you team latte or team cold brew?',
    context: 'Seasonal limited drinks keep drawing crowds at local cafes',
    briefing: {
      background:
        'Local coffee shops are seeing long lines again as limited seasonal drinks return. People compare not only taste but also price and how worth the wait it is.',
      facts: [
        { claim: 'Specialty cafes report longer morning lines', source: 'Google News' },
        { claim: 'Limited seasonal menus draw more visitors', source: 'Google News' },
      ],
      questions: ['Latte or cold brew?', 'Is the wait worth it?'],
      limitation: 'Based on headlines only, so the full articles may differ.',
    },
    lines: [
      { speaker: 'penguin', text: 'Hey everyone, the coffee shop down the street had a huge line this morning. What do you think?' },
      { speaker: 'cat', text: 'A line that long usually means the drink is good, but I want to check the price first.' },
      { speaker: 'dog', text: 'I would wait! Trying a new drink with friends sounds like the best part of the day.' },
      { speaker: 'fox', text: 'Really? Standing for thirty minutes for a cup sounds a little much to me.' },
      { speaker: 'rabbit', text: 'The seasonal ones are the fun part. I love that every month brings a new flavor.' },
      { speaker: 'bear', text: 'A warm cup and a slow walk is my idea of a perfect morning, honestly.' },
      { speaker: 'squirrel', text: 'Let us compare the prices. Some of these drinks cost more than a full lunch.' },
      { speaker: 'koala', text: 'Keep it simple. A regular coffee does the job and takes no time at all.' },
      { speaker: 'owl', text: 'So the real question is taste versus time, and everyone weighs it differently.' },
      { speaker: 'raccoon', text: 'I will just go try all of them and report back. That is the fastest way to know.' },
      { speaker: 'polar-bear', text: 'A good cup is worth waiting for sometimes, but not every single morning.' },
      { speaker: 'frog', text: 'I just like the foam on top! Anything with foam is a winner for me!' },
    ],
    summaryLine: 'We all see coffee differently, and that is what made it fun. Great chat!',
    createdAt: '2026-11-30T08:15:00.000Z',
  },
  {
    id: 'seed-en-short-form',
    locale: 'en',
    keyword: 'short-form videos',
    topic: 'Short videos are changing how people spend their evenings. Do you watch one or a whole hour?',
    context: 'Quick recommendations keep view time climbing late at night',
    briefing: {
      background:
        'Short-form video feeds keep growing, and many people find themselves watching far longer than planned. The quick jump between clips makes it hard to stop.',
      facts: [
        { claim: 'Short clips keep getting recommended by algorithms', source: 'Google News' },
        { claim: 'Viewing time rises late in the evening', source: 'Google News' },
      ],
      questions: ['One clip or a whole hour?', 'Can you actually stop?'],
      limitation: 'Based on headlines only, so the full articles may differ.',
    },
    lines: [
      { speaker: 'penguin', text: 'I opened the app for one clip last night and somehow lost an hour. Does that happen to you?' },
      { speaker: 'cat', text: 'That is by design. The next clip is always ready before you can decide to stop.' },
      { speaker: 'dog', text: 'I love it! Every new clip is a tiny surprise and there is always another one.' },
      { speaker: 'fox', text: 'A tiny surprise turns into a big time sink pretty fast, if you ask me.' },
      { speaker: 'rabbit', text: 'I like finding new creators. It feels like discovering a whole new hobby in ten seconds.' },
      { speaker: 'bear', text: 'I would rather watch one good long video and then go to bed early.' },
      { speaker: 'squirrel', text: 'Try setting a timer. Once the timer rings, the feed loses its hold on you.' },
      { speaker: 'koala', text: 'Just turn it off. The simplest solution is usually the one that works.' },
      { speaker: 'owl', text: 'The pattern is clear: short clips remove the natural pause between choices.' },
      { speaker: 'raccoon', text: 'I tried a timer and it worked for a day. Then I forgot all about it again.' },
      { speaker: 'deer', text: 'I only watch with someone else, so we can stop each other after a few clips.' },
      { speaker: 'frog', text: 'One more clip, then one more, then suddenly it is midnight! It is a trap!' },
    ],
    summaryLine: 'We all get pulled in differently, and that is what made it fun. Great chat!',
    createdAt: '2026-11-30T12:15:00.000Z',
  },
];

const JA_EPISODES: AnimalEpisode[] = [
  {
    id: 'seed-ja-winter-sweets',
    locale: 'ja',
    keyword: '冬のスイーツ',
    topic: '季節限定のスイーツが店に並ぶ。どれを試してみたい？',
    context: '寒くなると限定メニューの行列が復活する',
    briefing: {
      background: '寒い季節になると、限定スイーツを求めて店の前に行列ができる。味と価格、並ぶ価値があるかが話題になっている。',
      facts: [
        { claim: '季節限定メニューで朝から行列ができる', source: 'Google ニュース' },
        { claim: '新しい味を楽しみにする人が増えている', source: 'Google ニュース' },
      ],
      questions: ['どの味が好き？', '並ぶ価値はある？'],
      limitation: '見出しのみの情報なので本文とは異なることがあります。',
    },
    lines: [
      { speaker: 'penguin', text: 'ねえみんな、近所の店に季節限定のスイーツが並んだんだ。どう思う？' },
      { speaker: 'cat', text: '行列ができるってことは人気なんだね。まず値段を確認したいな。' },
      { speaker: 'dog', text: '食べたみたい！友達と一緒に並ぶのも楽しいと思うよ！' },
      { speaker: 'fox', text: '本当に？三十分も並ぶなら、ちょっと面倒だと思うけど。' },
      { speaker: 'rabbit', text: '毎月新しい味が出るのが楽しいよ。次は何が出るかわくわくする！' },
      { speaker: 'bear', text: '温かいスイーツをゆっくり食べる時間が好きだな。のんびりいこう。' },
      { speaker: 'squirrel', text: 'コスパで考えると少し高いよね。ほかの店と比べてみよう。' },
      { speaker: 'koala', text: 'シンプルに普通のケーキで十分だよ。並ぶ時間がもったいないな。' },
      { speaker: 'owl', text: 'つまり、味と時間のバランスをどう見るかってことだね。' },
      { speaker: 'raccoon', text: '自分で全部試して報告するよ！それが一番早い方法だし。' },
      { speaker: 'polar-bear', text: '良いものなら待つ価値はあると思う。でも毎回じゃないかな。' },
      { speaker: 'frog', text: '私は上にのっているクリームが好き！クリームがあれば大満足だよ！' },
    ],
    summaryLine: 'みんな考えが違うからこそ面白かったね。今日も楽しかった！',
    createdAt: '2026-11-30T08:15:00.000Z',
  },
];

const ZH_EPISODES: AnimalEpisode[] = [
  {
    id: 'seed-zh-winter-dessert',
    locale: 'zh',
    keyword: '冬季甜品',
    topic: '街角甜品店又排起限定新品的长队。你想试哪一个？',
    context: '天气转冷后限菜单更受欢迎了',
    briefing: {
      background: '天气转冷后，各家店纷纷推出限定甜品，门口又排起了长队。大家在意的是味道、价格，以及值不值得等。',
      facts: [
        { claim: '限定新品让店里早上就排起长队', source: 'Google 新闻' },
        { claim: '大家喜欢尝试每个季节的新口味', source: 'Google 新闻' },
      ],
      questions: ['喜欢哪种口味？', '排队值得吗？'],
      limitation: '内容基于标题，正文可能有所不同。',
    },
    lines: [
      { speaker: 'penguin', text: '大家快看，街角那家店又在排长队了，这次出了冬季限定甜品。' },
      { speaker: 'cat', text: '排这么长的队应该是真的好吃，不过我想先看看价格。' },
      { speaker: 'dog', text: '我想去试试！和朋友一起排队也挺开心的呀。' },
      { speaker: 'fox', text: '真的吗？我觉得等半个小时就为了一个甜点有点不划算。' },
      { speaker: 'rabbit', text: '我最喜欢每个季节的新口味了，每次都想知道下一个是什么。' },
      { speaker: 'bear', text: '冬天吃一口热乎乎的甜品，再慢慢走一走，就很幸福了。' },
      { speaker: 'squirrel', text: '还是要看性价比，有几家其实比午饭还贵呢。' },
      { speaker: 'koala', text: '简单点就好，普通款也很好吃，不用特意去排队。' },
      { speaker: 'owl', text: '所以重点还是味道和时间的取舍，每个人想法都不一样。' },
      { speaker: 'raccoon', text: '我直接都买回来尝一遍，然后告诉大家哪个最好吃！' },
      { speaker: 'polar-bear', text: '遇到真正喜欢的，等一等也值得，但也不用每次都去。' },
      { speaker: 'frog', text: '我最喜欢上面那层奶油！有奶油我就很开心啦！' },
    ],
    summaryLine: '大家对甜品看法不同才有意思。今天就聊到这吧！',
    createdAt: '2026-11-30T08:15:00.000Z',
  },
];

const ES_EPISODES: AnimalEpisode[] = [
  {
    id: 'seed-es-coffee',
    locale: 'es',
    keyword: 'cafés de especialidad',
    topic: 'Los cafés de especialidad vuelven a llenarse por la mañana. ¿Qué pides tú?',
    context: 'Cada vez más gente busca bebidas de temporada',
    briefing: {
      background: 'Los cafés de especialidad tienen colas otra vez por la mañana. La gente compara el sabor, el precio y si merece la pena esperar.',
      facts: [
        { claim: 'Los cafés de especialidad tienen colas por la mañana', source: 'Google News' },
        { claim: 'Las bebidas de temporada atraen a más gente', source: 'Google News' },
      ],
      questions: ['¿Latte o café frío?', '¿Merece la pena la cola?'],
      limitation: 'Solo hay titulares, así que el artículo completo puede diferir.',
    },
    lines: [
      { speaker: 'penguin', text: 'Oigan, la cafetería de la esquina tenía una cola enorme esta mañana. ¿Qué les parece?' },
      { speaker: 'cat', text: 'Una cola tan larga suele significar que está bueno, pero primero miraría el precio.' },
      { speaker: 'dog', text: '¡Yo esperaría! Probar algo nuevo con amigos es lo mejor del día.' },
      { speaker: 'fox', text: '¿En serio? Media hora de cola para una taza me parece demasiado.' },
      { speaker: 'rabbit', text: 'Lo divertido es que cada mes sacan un sabor nuevo. Siempre quiero probar el siguiente.' },
      { speaker: 'bear', text: 'Una taza caliente y un paseo tranquilo es mi mañana perfecta, la verdad.' },
      { speaker: 'squirrel', text: 'Comparemos precios. Algunas bebidas cuestan más que un almuerzo completo.' },
      { speaker: 'koala', text: 'Simple: un café normal hace lo mismo y no hay que esperar.' },
      { speaker: 'owl', text: 'Entonces la cuestión es sabor contra tiempo, y cada uno lo valora distinto.' },
      { speaker: 'raccoon', text: 'Yo iré a probarlos todos y les cuento. Es la forma más rápida de saberlo.' },
      { speaker: 'polar-bear', text: 'Un buen café merece la espera a veces, pero no todas las mañanas.' },
      { speaker: 'frog', text: '¡A mí me encanta la espuma! ¡Todo lo que tenga espuma me gusta!' },
    ],
    summaryLine: 'Nos gusta el café por pensar distinto. ¡Qué buen rato!',
    createdAt: '2026-11-30T08:15:00.000Z',
  },
];

const FR_EPISODES: AnimalEpisode[] = [
  {
    id: 'seed-fr-coffee',
    locale: 'fr',
    keyword: 'cafés de spécialité',
    topic: 'Les cafés de spécialité font à nouveau la queue le matin. Qu’en pensez-vous ?',
    context: 'Les boissons de saison attirent de plus en plus de monde',
    briefing: {
      background: 'Les cafés de spécialité ont à nouveau des files le matin. On compare le goût, le prix et le fait de valoir l’attente.',
      facts: [
        { claim: 'Les cafés de spécialité ont des files le matin', source: 'Google News' },
        { claim: 'Les boissons de saison attirent plus de monde', source: 'Google News' },
      ],
      questions: ['Latte ou café froid ?', 'La file vaut-elle le coup ?'],
      limitation: 'Basé sur les titres seulement, l’article complet peut différer.',
    },
    lines: [
      { speaker: 'penguin', text: 'Hé tout le monde, le café du coin avait une grande file ce matin. Qu’en pensez-vous ?' },
      { speaker: 'cat', text: 'Une file aussi longue veut dire que c’est bon, mais je vérifierais le prix d’abord.' },
      { speaker: 'dog', text: 'J’attendrais ! Essayer une nouvelle boisson avec des amis, c’est le meilleur moment !' },
      { speaker: 'fox', text: 'Vraiment ? Trente minutes pour une tasse, c’est un peu excessif à mon avis.' },
      { speaker: 'rabbit', text: 'J’aime les saveurs de saison. Chaque mois apporte quelque chose de nouveau, c’est fun.' },
      { speaker: 'bear', text: 'Une tasse chaude et une petite balade, c’est ma matinée idéale, franchement.' },
      { speaker: 'squirrel', text: 'Comparons les prix. Certaines boissons coûtent plus cher qu’un repas entier.' },
      { speaker: 'koala', text: 'Simple : un café normal suffit et on n’attend pas du tout.' },
      { speaker: 'owl', text: 'Donc la vraie question est goût contre temps, et chacun voit ça à sa façon.' },
      { speaker: 'raccoon', text: 'Je vais tout goûter et vous raconter. C’est le moyen le plus rapide de savoir.' },
      { speaker: 'polar-bear', text: 'Un bon café vaut parfois l’attente, mais pas tous les matins.' },
      { speaker: 'frog', text: 'J’adore la mousse ! Tout ce qui a de la mousse me plaît !' },
    ],
    summaryLine: 'Le café est plus amusant quand on pense différemment. Belle discussion !',
    createdAt: '2026-11-30T08:15:00.000Z',
  },
];

const DE_EPISODES: AnimalEpisode[] = [
  {
    id: 'seed-de-coffee',
    locale: 'de',
    keyword: 'Spezialitätencafés',
    topic: 'Spezialitätencafés haben morgens wieder lange Schlangen. Was denkt ihr?',
    context: 'Saisonale Getränke ziehen immer mehr Leute an',
    briefing: {
      background: 'Spezialitätencafés haben morgens wieder lange Schlangen. Leute vergleichen Geschmack, Preis und ob sich das Warten lohnt.',
      facts: [
        { claim: 'Spezialitätencafés haben morgens lange Schlangen', source: 'Google News' },
        { claim: 'Saisonale Getränke ziehen mehr Leute an', source: 'Google News' },
      ],
      questions: ['Latte oder Cold Brew?', 'Lohnt sich die Schlange?'],
      limitation: 'Nur basierend auf Überschriften, der Artikel kann abweichen.',
    },
    lines: [
      { speaker: 'penguin', text: 'Leute, das Café um die Ecke hatte heute Morgen eine lange Schlange. Was denkt ihr?' },
      { speaker: 'cat', text: 'Eine lange Schlange heißt meist, dass es gut ist. Ich würde aber erst den Preis prüfen.' },
      { speaker: 'dog', text: 'Ich würde warten! Ein neues Getränk mit Freunden zu probieren ist das Beste!' },
      { speaker: 'fox', text: 'Ehrlich? Dreißig Minuten für eine Tasse finde ich schon ziemlich viel.' },
      { speaker: 'rabbit', text: 'Die saisonalen Sorten sind das Schöne. Jeden Monat gibt es was Neues zu entdecken.' },
      { speaker: 'bear', text: 'Eine warme Tasse und ein langsamer Spaziergang sind mein perfekter Morgen.' },
      { speaker: 'squirrel', text: 'Vergleichen wir die Preise. Manche Getränke kosten mehr als ein ganzes Mittagessen.' },
      { speaker: 'koala', text: 'Ganz einfach: ein normaler Kaffee reicht und man wartet gar nicht.' },
      { speaker: 'owl', text: 'Es geht also um Geschmack gegen Zeit, und das bewertet jeder anders.' },
      { speaker: 'raccoon', text: 'Ich probiere einfach alles und berichte. So weiß man es am schnellsten.' },
      { speaker: 'polar-bear', text: 'Ein guter Kaffee ist die Wartezeit manchmal wert, aber nicht jeden Morgen.' },
      { speaker: 'frog', text: 'Ich liebe den Schaum! Alles mit Schaum ist für mich ein Gewinner!' },
    ],
    summaryLine: 'Kaffee ist gerade weil wir verschiedener Meinung sind spaßig. Schönes Gespräch!',
    createdAt: '2026-11-30T08:15:00.000Z',
  },
];

/** 로케일별 내장 시드. 비한국어 화면에서 한국어 시드가 노출되지 않는다. */
export const SEED_EPISODES_BY_LOCALE: Record<string, AnimalEpisode[]> = {
  ko: SEED_EPISODES,
  en: EN_EPISODES,
  ja: JA_EPISODES,
  zh: ZH_EPISODES,
  es: ES_EPISODES,
  fr: FR_EPISODES,
  de: DE_EPISODES,
};

/** 해당 언어의 시드 에피소드. 없으면 영어로 폴백한다. */
export function getSeedEpisodes(locale: string): AnimalEpisode[] {
  return SEED_EPISODES_BY_LOCALE[locale] ?? EN_EPISODES;
}
