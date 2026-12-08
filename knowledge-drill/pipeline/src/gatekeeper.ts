export interface GatekeeperInput {
  title: string;
  markdown: string;
  requireTechnical?: boolean;
  minChars?: number;
  isSection?: boolean;
}

export interface GatekeeperResult {
  keep: boolean;
  score: number;
  stage: 1 | 2 | 3;
  reason: string;
  metrics: {
    textChars: number;
    linkChars: number;
    codeChars: number;
    linkDensity: number;
    codeRatio: number;
    listRatio: number;
    technicalHits: number;
  };
}

const NOISE_TITLE =
  /^(书籍|招聘|内推|推荐|面试经验|面试题目|贡献|致谢|赞助|license|licence|contributing|contributors?|changelog|code of conduct|table of contents|contents|目录|目录结构|news|newsletter|sponsors?|jobs?|hiring|careers?|podcasts?|videos?|blogs?|community|contact|acknowledgements?)$/i;

const TOOL_MANUAL =
  /(npm install|pip install|yarn add|pnpm add|cargo install|brew install|docker run|apt-get install)/i;

const DURABILITY_NOISE =
  /(release notes?|changelog|version \d+\.\d+|migration guide|breaking changes?|deprecated in v?\d|upgrade guide|roadmap|benchmark results?)/i;

const TRADEOFF_WORDS =
  /trade-?offs?|latency|throughput|memory|cpu|complexity|consistency|availability|durability|security|scalab|overhead|contention|cache|lock|deadlock|bottleneck|cost|성능|메모리|복잡도|일관성|가용성|지연|처리량|비용|트레이드오프|동시성|교착|캐시|보안/gi;

const TECHNICAL_TERMS =
  /\b(algorithm|api|array|async|binary|buffer|cache|class|compiler|concurrency|constructor|css|database|deadlock|debug|dns|dom|encryption|event|exception|function|garbage|gc|git|graph|hash|heap|html|http|index|inheritance|input|interface|interpreter|javascript|json|kernel|latency|library|linked list|linux|loop|memory|mutex|network|node|object|operating system|os|packet|pointer|process|promise|protocol|python|query|queue|react|recursion|regex|render|request|runtime|scheduler|semaphore|server|socket|sql|stack|storage|stream|string|syntax|tcp|thread|tree|typescript|virtual|websocket)\b/gi;

const CJK_TERMS =
  /(进程|线程|内存|网络|算法|数据|协议|虚拟|缓存|索引|事务|锁|文件|系统|编译|链接|堆|栈|指针|对象|继承|多态|接口|设计模式|排序|查找|死锁|并发|中断|分页|页面|调度|字节|编码|数据库|服务|请求|响应|安全|加密|哈希|连接|端口|路由|容器|镜像|内核|信号|管道|集群|分布式|一致性|可用性|延迟|吞吐)/g;

function countMatches(text: string, pattern: RegExp): number {
  const matches = text.match(pattern);
  return matches?.length ?? 0;
}

function stripCode(markdown: string): string {
  return markdown.replace(/```[\s\S]*?```/g, ' ').replace(/~~~[\s\S]*?~~~/g, ' ');
}

function codeChars(markdown: string): number {
  let total = 0;
  for (const match of markdown.matchAll(/```[^\n]*\n([\s\S]*?)```/g)) {
    total += match[1].length;
  }
  return total;
}

function linkChars(markdown: string): number {
  let total = 0;
  for (const match of markdown.matchAll(/\[[^\]]*\]\([^)]*\)/g)) {
    total += match[0].length;
  }
  for (const match of markdown.matchAll(/https?:\/\/\S+/g)) {
    total += match[0].length;
  }
  return total;
}

function plainText(markdown: string): string {
  return stripCode(markdown)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^[>#*\-\s|]+/gm, ' ')
    .replace(/[*_~`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function listRatio(markdown: string): number {
  const lines = markdown.split('\n').filter((line) => line.trim());
  if (lines.length === 0) return 0;
  const listLines = lines.filter((line) => /^\s*([-*+]|\d+\.)\s+/.test(line));
  return listLines.length / lines.length;
}

export function gateContent(input: GatekeeperInput): GatekeeperResult {
  const markdown = input.markdown.trim();
  const text = plainText(markdown);
  const code = codeChars(markdown);
  const links = linkChars(markdown);
  const totalChars = Math.max(1, text.length + code + links);
  const linkDensity = links / totalChars;
  const codeRatio = code / totalChars;
  const ratio = listRatio(markdown);
  const technicalHits =
    countMatches(text, TECHNICAL_TERMS) +
    countMatches(text, CJK_TERMS) +
    countMatches(text, TRADEOFF_WORDS);
  const metrics = {
    textChars: text.length,
    linkChars: links,
    codeChars: code,
    linkDensity,
    codeRatio,
    listRatio: ratio,
    technicalHits,
  };
  const minChars = input.minChars ?? (input.isSection ? 220 : 320);

  if (NOISE_TITLE.test(input.title.trim())) {
    return {
      keep: false,
      score: 0,
      stage: 1,
      reason: '제목이 목록·채용·도구·라이선스 같은 비지식 항목이에요.',
      metrics,
    };
  }
  if (text.length < minChars && code < minChars) {
    return {
      keep: false,
      score: 1,
      stage: 2,
      reason: `본문이 너무 짧아요(${text.length}자, 기준 ${minChars}자).`,
      metrics,
    };
  }
  if (text.length < 120 && ratio > 0.7) {
    return { keep: false, score: 1, stage: 2, reason: '거의 모든 줄이 링크 목록이에요.', metrics };
  }
  if (linkDensity > 0.4 && codeRatio < 0.15 && ratio > 0.45) {
    return {
      keep: false,
      score: 1,
      stage: 2,
      reason: `링크가 본문의 ${Math.round(linkDensity * 100)}%를 차지하는 목록 문서예요.`,
      metrics,
    };
  }
  if (input.requireTechnical && technicalHits < 3 && text.length < 1200) {
    return {
      keep: false,
      score: 2,
      stage: 2,
      reason: '기술 개념·원리보다 일반론·홍보성 서술 비중이 높아요.',
      metrics,
    };
  }

  let score = 2;
  if (text.length >= 500) score += 1;
  if (text.length >= 1500) score += 1;
  if (codeRatio > 0.08) score += 1;
  if (technicalHits >= 6) score += 1;
  if (countMatches(text, TRADEOFF_WORDS) >= 2) score += 1;
  score = Math.max(0, Math.min(5, score));

  if (DURABILITY_NOISE.test(`${input.title}\n${text.slice(0, 400)}`) && score < 4) {
    return {
      keep: false,
      score,
      stage: 3,
      reason: '릴리스 노트·버전 변경·마이그레이션 안내처럼 반감기가 짧은 내용이에요.',
      metrics,
    };
  }
  if (TOOL_MANUAL.test(text) && text.length < 900 && codeRatio < 0.12) {
    return {
      keep: false,
      score,
      stage: 3,
      reason: '설치법·API 파라미터 나열 위주의 도구 매뉴얼이에요.',
      metrics,
    };
  }
  if (score < 3) {
    return {
      keep: false,
      score,
      stage: 3,
      reason: '5년 뒤에도 통하는 원리·메커니즘·트레이드오프가 부족해요.',
      metrics,
    };
  }
  return {
    keep: true,
    score,
    stage: 3,
    reason: `지식 밀도 ${score}/5 — 원리·메커니즘 서술이 충분해요.`,
    metrics,
  };
}
