import type { AnimalEpisode } from '../services/animalEpisodeService.ts';

/**
 * Supabase 미설정(로컬 개발) 또는 네트워크 장애 시 즉시 재생할 완성 에피소드 3편.
 * 각 편은 14턴 내외이며 16종 동물이 고루 등장한다. 브라우저 LLM 호출은 0회다.
 */
export const SEED_EPISODES: AnimalEpisode[] = [
  {
    id: 'seed-bungeoppang-map',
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
    id: 'seed-running-crew',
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
    id: 'seed-ai-assistant',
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
