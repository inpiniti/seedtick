# 고전 CS 논문 핵심 해부

> 자동 컴파일된 도메인 백과사전입니다. 원자 카드 23개 · 2026-12-08

## 목차

1. [Data Fusion](#data-fusion)
2. [Data Replication](#data-replication)
3. [Fault Protection](#fault-protection)
4. [Included Papers](#included-papers)
5. [Mesh Editing](#mesh-editing)
6. [End-to-End Argument](#end-to-end-argument)
7. [Artificial Intelligence](#artificial-intelligence)
8. [Hosted Papers](#hosted-papers)
9. [Hosted Papers :openfilefolder](#hosted-papers-openfilefolder)
10. [Mathematics](#mathematics)
11. [Memory Management](#memory-management)
12. [Organizational Simulation](#organizational-simulation)
13. [Physics](#physics)
14. [README](#readme)
15. [Software Engineering](#software-engineering)
16. [MapReduce: 대규모 데이터 처리 모델](#mapreduce-대규모-데이터-처리-모델)
17. [Bigtable: 희소 정렬 분산 맵](#bigtable-희소-정렬-분산-맵)
18. [GFS: 대규모 분산 파일시스템](#gfs-대규모-분산-파일시스템)
19. [Information Retrieval](#information-retrieval)
20. [Raft: 이해하기 쉬운 합의 알고리즘](#raft-이해하기-쉬운-합의-알고리즘)
21. [Dynamo: 고가용성 키-값 저장소](#dynamo-고가용성-키-값-저장소)
22. [Paxos: 분산 합의의 원형](#paxos-분산-합의의-원형)
23. [Spanner: TrueTime과 외부 일관성](#spanner-truetime과-외부-일관성)

---

## Data Fusion

- **ID**: `paper.data-fusion-1x9o` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Data Fusion, New Approach

### 1. 한 줄 핵심 정의

:scroll: A New Approach to Linear Filtering and Prediction Problems by R. E. Kalman

### 2. 왜 필요한가

‘Data Fusion’은(는) papers-we-love/papers-we-love의 `data_fusion/README.md` 원문 “Data Fusion”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

* [:scroll:](a-new-approach-to-linear-filtering-and-prediction-problems.pdf) [A New Approach to Linear Filtering and Prediction Problems](https://eceweb1.rutgers.edu/~gajic/pdffiles/519KalmanFiltering/kalman1960.pdf) by R. E. Kalman

> The Kalman Filter is a prediction-correction algorithm named after Rudolf E. Kálmán (1930-2016), by which we calculate recursively a dynamical system state at time t_{k} using state at previous time u_{k-1} and new information b_{k} only. This technique is presented as a generalization of the least squares model for problems with varying mean and additive noise.

> The Kalman Filter was first applied to the problem of trajectory estimation for the NASA Apollo space program (in the 1960s) and incorporated in the Apollo space navigation computer. It is also used in the guidance and navigation systems of the NASA Space Shuttle and the attitude control and navigation systems of the International Space Station. In other words, it is mostly used for positioning and navigation systems, but it can be generalized to any time series under suitable conditions. &mdash;@eramirem

### 8. 인출 체크포인트

- [ ] ‘Data Fusion’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Data Fusion’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Data Fusion’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/data_fusion/README.md#L1` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/data_fusion/README.md

---

## Data Replication

- **ID**: `paper.data-replication-1wmh` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Data Replication, Data Replication

### 1. 한 줄 핵심 정의

:scroll: Immutability Changes Everything An overview on the patterns in computing leveraging immutability. Nowadays, keeping immutable copies of data is almost inexpensive. One of the advantages of this fact is that it can alleviate the burden of coordinated accesses to the data in the different layers of the SW/HW stack. :scroll: A comprehensive study of Convergent and Commutative Replicated Data Types Eventual con…

### 2. 왜 필요한가

‘Data Replication’은(는) papers-we-love/papers-we-love의 `data_replication/README.md` 원문 “Data Replication”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Data Replication

* :scroll: [Immutability Changes Everything](http://cidrdb.org/cidr2015/Papers/CIDR15_Paper16.pdf)
    > An overview on the patterns in computing leveraging immutability. 
    Nowadays, keeping immutable copies of data is almost inexpensive. One of the advantages of this fact is that it 
    can alleviate the burden of coordinated accesses to the data in the different layers of the SW/HW stack.
* :scroll: [A comprehensive study of Convergent and Commutative Replicated Data Types](a-comprehensive-study-of-convergent-and-communative-replicated-data-types.pdf)
    > Eventual consistency aims to ensure that replicas of some mutable shared object converge without foreground synchronisation.  We study a principled approach: to base the design of shared data types on some simple formal conditions that are sufficient to guarantee even- tual consistency. We call these types Convergent or Commutative Replicated Data Types (CRDTs).

### 8. 인출 체크포인트

- [ ] ‘Data Replication’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Data Replication’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Data Replication’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/data_replication/README.md#L1` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/data_replication/README.md

---

## Fault Protection

- **ID**: `paper.fault-protection-lejf` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Fault Protection, Fault Protection Fundamentals

### 1. 한 줄 핵심 정의

GN&C Fault Protection Fundamentals As software becomes more and more integrated in our daily lives, we need, more than ever, for the software we write to work reliably in a wide range of conditions--even, and especially, in unexpected conditions. This paper, written by Robert Rasmussen from the Jet Propulsion Laboratory in 2008, documents and explains some fundamental principles about designing fault tolerant system…

### 2. 왜 필요한가

‘Fault Protection’은(는) papers-we-love/papers-we-love의 `faults_and_verification/README.md` 원문 “Program Faults and Verification > Fault Protection”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

* [GN&C Fault Protection Fundamentals](https://dataverse.jpl.nasa.gov/api/access/datafile/3492)
> As software becomes more and more integrated in our daily lives, we
> need, more than ever, for the software we write to work reliably in a
> wide range of conditions--even, and especially, in unexpected
> conditions. This paper, written by Robert Rasmussen from the Jet
> Propulsion Laboratory in 2008, documents and explains some fundamental
> principles about designing fault tolerant systems as learned through
> the hard-won experience of designing Guidance, Navigation, and Control
> (GN&C) systems for spacecraft. This paper is rich in principles,
> examples, and advice, and has a lot to offer to our industry
> generally--even for those of us who don't actively work on software for
> spaceships!

### 8. 인출 체크포인트

- [ ] ‘Fault Protection’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Fault Protection’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Fault Protection’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/faults_and_verification/README.md#L11` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/faults_and_verification/README.md

---

## Included Papers

- **ID**: `paper.included-papers-1ddb` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Included Papers, Theoretician

### 1. 한 줄 핵심 정의

:scroll: A Theoretician's Guide to the Experimental Analysis of Algorithms (David S. Johnson): An exceptionally well-written guide to correctly evaluating algorithms by experimental analysis. The techniques described in this paper do not only apply to theoreticians although the title might lead one to believe so. The examples used in this paper and specifically the method of listing straight-forward principles illus…

### 2. 왜 필요한가

‘Included Papers’은(는) papers-we-love/papers-we-love의 `experimental_algorithmics/README.md` 원문 “Experimental Algorithmics > Included Papers”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

* :scroll: [A Theoretician's Guide to the Experimental Analysis of Algorithms](a-theoreticians-guide-to-the-experimental-analysis-of-algorithms.pdf) (David S. Johnson): An exceptionally well-written guide to correctly evaluating algorithms by experimental analysis. The techniques described in this paper do not only apply to theoreticians although the title might lead one to believe so. The examples used in this paper and specifically the method of listing straight-forward principles illustrated by pit-falls and pet peeves make for an excellent must-read for everyone intending to publish experimental algorithm results.

> 보강 출처: papers-we-love/papers-we-love/languages/README.md

* :scroll: [On the Expressive Power of Programming Languages](scp91-felleisen.ps.gz) [sciencedirect](https://www.sciencedirect.com/science/article/pii/016764239190036W)(Matthias Felleisen): "The literature on programming languages contains an abundance of informal claims on the relative expressive power of programming languages, but there is no framework for formalizing such statements nor for deriving interesting consequences. As a first step in this direction, we develop a formal notion of expressiveness and investigate its properties. To demonstrate the theory's closeness to published intuitions on expressiveness, we analyze the expressive power of several extensions of functional languages. Based on these results, we believe that our system correctly captures many of the informal ideas on expressiveness, and that it constitutes a good basis for further research in this direction. " (abstract)

### 8. 인출 체크포인트

- [ ] ‘Included Papers’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Included Papers’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Included Papers’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/experimental_algorithmics/README.md#L6` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/experimental_algorithmics/README.md
- `papers-we-love/papers-we-love/languages/README.md#L5` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/languages/README.md

---

## Mesh Editing

- **ID**: `paper.mesh-editing-8nn9` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Mesh Editing, PushPull

### 1. 한 줄 핵심 정의

Of all the ways to manipulate a 3D mesh, push/ technique popularized by SketchUp is one of the most approachable and fun. PushPull++ is a recent paper that elaborates on the technique, cleaning up a lot of edge cases and unlocking new features, using wonderfully straightforward math. The potential for 3D modeling tools or procedural mesh generation APIs built on these simple ideas is very exciting. The paper present…

### 2. 왜 필요한가

‘Mesh Editing’은(는) papers-we-love/papers-we-love의 `computer_graphics/README.md` 원문 “Mesh Editing”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

* [PushPull++](http://peterwonka.net/Publications/pdfs/2014.SG.Lipp.PushPull.pdf)

    > Of all the ways to manipulate a 3D mesh, push/ technique popularized by SketchUp is one of the most approachable and fun. PushPull++ is a recent paper that elaborates on the technique, cleaning up a lot of edge cases and unlocking new features, using wonderfully straightforward math. The potential for 3D modeling tools or procedural mesh generation APIs built on these simple ideas is very exciting.
    > The paper presents the technique and the tool that the authors built. I will focus on the technique, as s the part I loved more in this paper (quote by Ramsey Nasser).

### 8. 인출 체크포인트

- [ ] ‘Mesh Editing’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Mesh Editing’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Mesh Editing’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/computer_graphics/README.md#L42` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/computer_graphics/README.md

---

## End-to-End Argument

- **ID**: `paper.end-to-end-argument` · **난이도**: ★★★☆☆ · **빈출**: 3/5 · **품질**: curated
- **English**: End-to-End Argument, Function Placement, Reliability, Checksum

### 1. 한 줄 핵심 정의

End-to-End Argument는 어떤 기능(신뢰성·보안·중복 제거 등)은 네트워크 중간이 아니라 통신의 양 끝점에서 완전하게 구현해야 한다는 설계 원칙이다.

### 2. 왜 필요한가

중간 계층이 모든 것을 보장한다고 가정하면, 그 가정이 깨질 때 애플리케이션이 데이터 손상·중복·보안 문제를 겪는다. 이 원칙은 “어디에 기능을 둘 것인가”를 판단하는 기준을 제공한다.

### 3. 내부 동작 메커니즘

1. **기본 논리**: 파일 전송의 신뢰성을 예로 들면, 중간 노드가 패킷을 재전송해도 최종 호스트의 디스크 쓰기·애플리케이션 처리까지 보장하지 못한다. 결국 양 끝점이 checksum과 재시도로 완전성을 확인해야 한다.
2. **중간 기능의 가치**: 완전한 end-to-end 검사가 있어도 중간 계층의 checksum/재전송은 성능·비용을 줄이는 보조 수단이 될 수 있다. 원칙은 “중간 기능을 없애라”가 아니라 “최종 보장을 중간에 위임하지 말라”이다.
3. **보안**: 암호화는 중간 프록시가 아니라 통신 당사자 간에 종단간으로 해야 중간자·프록시 신뢰 문제를 줄인다.
4. **중복 제거/압축**: 중간에서 최적화할 수 있지만, 끝점이 최종 무결성을 검증해야 한다.
5. **설계 질문**: “이 기능이 실패하면 누가 최종적으로 책임지는가?” → 그 주체가 끝점이면 끝점에 완전한 검사를 둔다.

### 4. 비교와 트레이드오프

| 기능 | 중간 계층 | 끝점 |
| :--- | :--- | :--- |
| 재전송 | 성능 최적화 | 최종 신뢰성 |
| 체크섬 | 빠른 감지 | 최종 무결성 |
| 암호화 | 홉 보안 | 종단간 보안 |
| 중복 제거 | 대역폭 절감 | 정확성 보장 |
| 인증 | 프록시 인증 | 사용자 인증 |

### 5. 코드 예시

```text
[송신 앱] --checksum--> [라우터/프록시] --재전송--> [수신 앱]
수신 앱: checksum 검증 + 중복 제거 + 순서 복원
→ 중간이 실패해도 최종 데이터 무결성 보장
```

### 6. 흔한 오개념

- **오개념**: End-to-End 원칙은 중간 계층의 모든 기능을 제거하라는 뜻이다.
  - **실제**: 중간 기능은 성능·비용 최적화로 유용할 수 있다. 다만 최종 보장은 끝점에 두어야 한다는 원칙이다.
- **오개념**: TCP가 신뢰성을 보장하므로 애플리케이션 검증은 필요 없다.
  - **실제**: TCP는 전송 구간의 바이트 순서·무결성을 보장하지만, 애플리케이션 수준의 의미·중복·재시작·프록시 변조까지 보장하지 않는다. 필요한 경우 앱 체크섬/멱등성이 필요하다.
- **오개념**: TLS를 종료하는 프록시가 있어도 종단간 보안은 그대로다.
  - **실제**: 프록시가 TLS를 종료하면 그 지점에서 평문이 노출된다. 진짜 종단간 보안이 필요하면 프록시가 내용을 볼 수 없어야 한다.

### 7. 엣지 케이스

- CDN/프록시 캐시는 end-to-end 무결성 검증과 충돌할 수 있어 캐시 키·서명 설계가 필요하다.
- IoT/저전력 환경에서는 끝점 검증 비용이 커 중간 최적화와 균형을 잡는다.
- 규제 환경에서는 중간 감사 로그가 필요해 종단간 암호화와 충돌할 수 있다.

### 8. 인출 체크포인트

- [ ] End-to-End 원칙의 핵심 질문(최종 보장 주체)을 설명했는가
- [ ] 중간 기능이 보조 최적화로 유효함을 설명했는가
- [ ] TCP 신뢰성과 애플리케이션 수준 보장의 차이를 설명했는가
- [ ] TLS 종료 프록시의 보안 함의를 설명했는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/networking/end-to-end-argument.md` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/networking/end-to-end-argument.md

---

## Artificial Intelligence

- **ID**: `paper.artificial-intelligence-p8sq` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Artificial Intelligence, Analysis

### 1. 한 줄 핵심 정의

:scroll: Analysis of Three Bayesian Network Inference Algorithms: Variable Elimination, Likelihood Weighting, and Gibbs Sampling by Rose F. Liu, Rusmin Soetjipto

### 2. 왜 필요한가

‘Artificial Intelligence’은(는) papers-we-love/papers-we-love의 `artificial_intelligence/README.md` 원문 “Artificial Intelligence”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

* :scroll: [Analysis of Three Bayesian Network Inference Algorithms: Variable Elimination, Likelihood Weighting, and Gibbs Sampling](3-bayesian-network-inference-algorithm.pdf) by Rose F. Liu, Rusmin Soetjipto

* :scroll: [Efficient Selectivity and Backup Operators in Monte-Carlo Tree Search](efficient-selectivity-and-backup-operators-in-monte-carlo-tree-search.pdf)

* [Computing Machinery and Intelligence](http://www.csee.umbc.edu/courses/471/papers/turing.pdf) by A.M. Turing

* [Judea Pearl](http://bayes.cs.ucla.edu/jp_home.html) folder - Papers by Judea Pearl, 2011 winner of the ACM Turing Award.
   * [:open_file_folder: Summary of Papers](judea_pearl/)

* [Mastering the Game of Go with Deep Neural Networks and Tree Search](https://www.nature.com/articles/nature16961) by Silver et al.

* [A Universal Music Translation Network (2018)](https://arxiv.org/pdf/1805.07848.pdf) by Noam Mor, Lior Wolf, Adam Polyak & Yaniv Taigman
    > This paper proposes a method for translating music across musical instruments, genres, and styles. It is based on a multi-domain wavenet autoencoder, with a shared encoder and a disentangled latent space that is trained end-to-end on waveforms. Employing a diverse training dataset and large net capacity, the domain-independent encoder enables translation even from musical domains that were not seen during training. The method is unsupervised and does not rely on supervision in the form of matched samples between domains or musical transcriptions. This method is evaluated on NSynth, as well as on a dataset collected from professional musicians, and achieve convincing translations, even when translating from whistling, potentially enabling the creation of instrumental music by untrained humans.

* [Attention is all you need](https://arxiv.org/pdf/1706.03762.pdf) by Ashish Vaswani et al.

* [ReAct: Synergizing Reasoning and Acting in Language Models (2023)](https://arxiv.org/pdf/2210.03629.pdf) by Shunyu Yao, Jeffrey Zhao, Dian Yu, Nan Du, Izhak Shafran, Karthik Narasimhan, Yuan Cao
    > While large language models (LLMs) have demonstrated impressive performance across various NLP tasks, their abilities in reasoning (e.g. chain-of-thought prompting) and acting (e.g. action plan generation) have primarily been studied as separate topics. In this paper, we explore the use of LLMs to generate both reasoning traces and task-specific actions in an interleaved manner, allowing for greater synergy between the two: reasoning traces help the model induce, track, and update action plans as well as handle exceptions, while actions allow it to interface with external sources to gather additional information.

### 8. 인출 체크포인트

- [ ] ‘Artificial Intelligence’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Artificial Intelligence’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Artificial Intelligence’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/artificial_intelligence/README.md#L1` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/artificial_intelligence/README.md

---

## Hosted Papers

- **ID**: `paper.hosted-papers-1t47` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Hosted Papers, Sparse Johnson-Lindenstrauss Transform

### 1. 한 줄 핵심 정의

:scroll: A Sparse Johnson-Lindenstrauss Transform

### 2. 왜 필요한가

‘Hosted Papers’은(는) papers-we-love/papers-we-love의 `machine_learning/README.md` 원문 “Machine Learning > Hosted Papers”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

* :scroll: **[A Sparse Johnson-Lindenstrauss Transform](dimensionality_reduction/a-sparse-johnson-lindenstrauss-transform.pdf)**

    The JLT is still computationally expensive for a lot of applications and one goal would be to minimize the overall operations needed to do the aforementioned matrix multiplication. This paper showed that a goal of a `O(k log d)` algorithm (e.g. `(log(d))^2)` may be attainable by showing that very sparse, structured random matrices could provide the *JL* guarantee on pairwise distances.

    *Dasgupta, Anirban, Ravi Kumar, and Tamás Sarlós. "A sparse johnson: Lindenstrauss transform." Proceedings of the forty-second ACM symposium on Theory of computing. ACM, 2010. Available: [arXiv/cs/1004:4240](http://arxiv.org/abs/1004.4240)*

* :scroll: **[Towards a unified theory of sparse dimensionality reduction in Euclidean space](dimensionality_reduction/toward-a-unified-theory-of-sparse-dimensionality-reduction-in-euclidean-space.pdf)**

    This paper attempts to layout the generic mathematical framework (in terms of convex analysis and functional analysis) for sparse dimensionality reduction. The first author is a Fields Medalist who is interested in taking techniques for Banach Spaces and applying them to this problem. This paper is a very technical paper that attempts to answer the question, "when does a sparse embedding exist deterministically?" (e.g. doesn't require drawing random matrices).

    *Bourgain, Jean, and Jelani Nelson. "Toward a unified theory of sparse dimensionality reduction in euclidean space." arXiv preprint arXiv:1311.2542; Accepted in an AMS Journal but unpublished at the moment  (2013). Available: http://arxiv.org/abs/1311.2542*


* :scroll: **[Understanding Deep Convolutional Networks](Understanding-Deep-Convolutional-Networks.pdf)** by Mallat

  Stéphane Mallat proposes a model by which renormalisation can identify self-similar structures in deep networks.  [This video of Curt MacMullen discussing renormalization](https://www.youtube.com/watch?v=_qjPFF5Gv1I) can help with more context. 
  
* :scroll: **[General self-similarity: an overview](General-self-similarity--an-overview.pdf)** by Leinster

  Dr. Leinster's paper provides a concise, straightforward, picture of self-similarity, and its role in renormalization.

### 8. 인출 체크포인트

- [ ] ‘Hosted Papers’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Hosted Papers’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Hosted Papers’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/machine_learning/README.md#L62` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/machine_learning/README.md

---

## Hosted Papers :openfilefolder

- **ID**: `paper.hosted-papers-openfilefolder-1ats` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Hosted Papers, Probabilistic Counting Algorithms

### 1. 한 줄 핵심 정의

:scroll: Probabilistic Counting Algorithms for Database Applications

### 2. 왜 필요한가

‘Hosted Papers :openfilefolder’은(는) papers-we-love/papers-we-love의 `sublinear_algorithms/README.md` 원문 “Sublinear Algorithms > Hosted Papers :openfilefolder”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

* :scroll: **[Probabilistic Counting Algorithms for Database Applications](https://github.com/papers-we-love/papers-we-love/blob/main/sublinear_algorithms/1985-Flajolet-Probabilistic-counting.pdf)**

    This paper introduces a class of probabilistic counting algorithms with which one can estimate the number of distinct elements in a large collection of data (typically a large file stored on disk) in a single pass using only a small additional storage (typically less than a hundred binary words) and only a few operations per element scanned. The algorithms are based on statistical observations made on bits of hashed values of records. They are by construction totally insensitive to the replicative structure of elements in the file; they can be used in the context of distributed systems without any degradation of performances and prove especially useful in the context of data bases query optimisation

    *Flajolet, Philippe, and G. Nigel Martin. "Probabilistic counting algorithms for data base applications." Journal of computer and system sciences 31.2 (1985): 182-209.*

* :scroll: **[An Elementary Proof of a Theorem of Johnson and Lindenstrauss](https://github.com/papers-we-love/papers-we-love/blob/main/sublinear_algorithms/An-Elementary-Proof-of-a-Theorem-of-Johnson-and-Lindenstrauss.pdf)**

    A result of Johnson and Lindenstrauss shows that a set of n points in high dimensional Euclidean space can be mapped into an `O(log n/ϵ2)-dimensional` Euclidean space such that the distance between any two points changes by only a factor of `(1 ± ϵ)`. In this note, we prove this theorem using elementary probabilistic techniques.

    *Dasgupta, Sanjoy, and Anupam Gupta. "An elementary proof of a theorem of Johnson and Lindenstrauss." Random Structures & Algorithms 22.1 (2003): 60-65.*

### 8. 인출 체크포인트

- [ ] ‘Hosted Papers :openfilefolder’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Hosted Papers :openfilefolder’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Hosted Papers :openfilefolder’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/sublinear_algorithms/README.md#L3` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/sublinear_algorithms/README.md

---

## Mathematics

- **ID**: `paper.mathematics-1jqt` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Mathematics, The Transcendence

### 1. 한 줄 핵심 정의

:scroll: The Transcendence of Pi by Steve Mayer

### 2. 왜 필요한가

‘Mathematics’은(는) papers-we-love/papers-we-love의 `mathematics/README.md` 원문 “Mathematics”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

* :scroll: [The Transcendence of Pi](transcendence-of-pi.pdf) by Steve Mayer

* :scroll: [Tilings](tilings.pdf) by Ardila

  The paper covers a broad swath of the topic on analysis of tiling, and related strategies.

* :scroll: [From Dominoes to Hexagons](from-dominoes-to-hexagons.pdf) by Thurston

  A paper on the generalization of tilings across different base planes.

* :scroll: [Graph Isomorphism and Representation Theory](graph-isomorphism-and-representation-theory.pdf) by Daniel Litt

  The *graph isomorphism problem* shows how to construct graphs using a simple building-block ("basis"). The same method applies to finding different building blocks to construct the same things. This technique can be applied to file systems, greplin, trees, virtual DOM, etc.

  A short paper, it also shows how to use `𝔰𝔩₂(ℂ)` as a simple mathematical object that leads into the area of real mathematics—representation theory.

* [Conway's ZIP proof](https://www.maths.ed.ac.uk/~v1ranick/papers/francisweeks.pdf) by George Francis and Jeffrey Weeks

  This paper presents a classification proof: "How can it be that you know something about _all possible_ `X`, even the `xϵX` you haven’t seen yet?" The well-diagramed discussion requires no calculus, crypto, ML, or dense notation, making it good for most knowledge levels.

* [Packing of Spheres](http://neilsloane.com/doc/Me109.pdf) by N. Sloane

  Discusses the role of E8 & Leech lattices in optimal codes for mathematically-ideal compression. Ikosahedrons, a tool in this investigation, are also presented.

* [Some Underlying Geometric Notions](https://pi.math.cornell.edu/~hatcher/AT/AT.pdf) by Hatcher

  High-Level survey which relates disparate topics, e.g. Platonic solids (A-D-E), Milnor’s exceptional fibre, and algebra.

* [What is a Young Tableaux?](https://www.ams.org/notices/200702/whatis-yong.pdf) by Alexander Yong

  Young Tableau appear in combinatoric problems, representation theory, and the calculus of Grassmannians. Another common topic is sorting, and smarter ways to organise sub-sorts.

### 8. 인출 체크포인트

- [ ] ‘Mathematics’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Mathematics’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Mathematics’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/mathematics/README.md#L1` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/mathematics/README.md

---

## Memory Management

- **ID**: `paper.memory-management-13ou` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Memory Management, Unified Theory

### 1. 한 줄 핵심 정의

A Unified Theory of Garbage Collection

### 2. 왜 필요한가

‘Memory Management’은(는) papers-we-love/papers-we-love의 `memory_management/README.md` 원문 “Memory Management”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

* [A Unified Theory of Garbage Collection](https://web.eecs.umich.edu/~weimerw/2012-4610/reading/bacon-garbage.pdf)

* [Teaching Garbage Collection without Implementing Compilers or Interpreters](https://cs.brown.edu/~sk/Publications/Papers/Published/cgkmf-teach-gc/paper.pdf)

* [Message Analysis Guided Allocation and Low Pause Incremental GC in a Concurrent Language](http://user.it.uu.se/~kostis/Papers/ismm04.pdf)

* [And Then There Were None: A Stall-Free Real-Time Garbage Collector for Reconfigurable Hardware](https://cacm.acm.org/magazines/2013/12/169948-and-then-there-were-none/fulltext)

* [The Slab Allocator: An Object-Caching Kernel Memory Allocator](https://www.usenix.org/legacy/publications/library/proceedings/bos94/bonwick.html)
  - [ASCII version](https://www.usenix.org/legacy/publications/library/proceedings/bos94/full_papers/bonwick.a)
  - [POSTSCRIPT version](https://www.usenix.org/legacy/publications/library/proceedings/bos94/full_papers/bonwick.ps)

* :scroll: [ScatterAlloc: Massively Parallel Dynamic Memory Allocation for the GPU](https://markussteinberger.net/papers/ScatterAlloc.pdf)

  Presents a useful algorithm as well as considerations relevant to designing algorithms for GPUs.


* [:scroll:](making-lockless-synchronization-fast.pdf) [Making Lockless Synchronization Fast: Performance Implications of Memory Reclamation](http://www.rdrop.com/users/paulmck/RCU/hart_ipdps06.pdf)
 
    Multicore systems are ubiquitous but modern concurrent programming
techniques still do not see wide-spread adoption. Most concurrent software
(developed in low-level languages) still relies on error-prone and unscalable
memory management techniques for correctness despite the introduction of
superior methods over 30 years ago. Safe memory reclamation allows for
performant and robust memory management that is also suitable for advanced
concurrent programming techniques such as non-blocking synchronization. If
properly used, safe memory reclamation techniques allow improved performance and
simplicity without the complexity of full-blown garbage collection. This paper
provides a terrific overview of common safe memory reclamation mechanisms and
then explores their performance implications.

### 8. 인출 체크포인트

- [ ] ‘Memory Management’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Memory Management’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Memory Management’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/memory_management/README.md#L1` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/memory_management/README.md

---

## Organizational Simulation

- **ID**: `paper.organizational-simulation-3ckp` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Organizational Simulation, Common Ground

### 1. 한 줄 핵심 정의

:scroll: Common Ground and Coordination in Joint Activity by Klein, Feltovich, and Woods

### 2. 왜 필요한가

‘Organizational Simulation’은(는) papers-we-love/papers-we-love의 `software_engineering_orgs/README.md` 원문 “Software Engineering Organizations > Organizational Simulation”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

* [:scroll:](common-ground-and-coordination-in-joint-activity.pdf) [Common Ground and Coordination in Joint Activity](http://www.researchgate.net/profile/David-Woods-19/publication/227992178_Common_Ground_and_Coordination_in_Joint_Activity/links/5ba284c892851ca9ed15cdc0/Common-Ground-and-Coordination-in-Joint-Activity.pdf) by Klein, Feltovich, and Woods

  > The paper is the result of what happens when people with backgrounds in mathematics, psychology, and artificial intelligence (Feltovich and Bradshaw) get together to ask questions about how teams operate alongside the originators of modern decision-making and cognitive systems engineering research (Klein and Woods). The concepts outlined in the paper have provided frames and directions in designing tools and environments where successful work requires multiple actors (whether they are people or software agents!) to succeed. This seminal paper takes a deep dive into not just people and teamwork, but what comprises the sometimes invisible activity of coordination, collaboration, cooperation, and the contracts and expectations entities have with each other along the way. The paper has had far-reaching influence in multiple domains: military intelligence, space transportation and aviation, and more recently: software engineering and operations on the web. Let me walk you through where this paper came from, what makes this paper critical to the future of software, and a hint about what I'm sure it means about the future. - @allspaw

### 8. 인출 체크포인트

- [ ] ‘Organizational Simulation’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Organizational Simulation’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Organizational Simulation’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/software_engineering_orgs/README.md#L16` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/software_engineering_orgs/README.md

---

## Physics

- **ID**: `paper.physics-11hu` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Physics, Physics

### 1. 한 줄 핵심 정의

:scroll: On the attraction of two perfectly conducting plates

### 2. 왜 필요한가

‘Physics’은(는) papers-we-love/papers-we-love의 `physics/README.md` 원문 “Physics”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Physics

* :scroll: [On the attraction of two perfectly conducting plates](on-the-attraction-of-two-perfectly-conducting-plates.pdf)

* :scroll: [On the electrodynamics of moving bodies](on-the-electrodynamics-of-moving-bodies.pdf)

* :scroll: [Buridan's Principle](buridans-principle.pdf)

    Description by Tom Santero: 
    
    > In 1984 Leslie Lamport began to observe the glitch problem [0] occurs in everyday life. Realizing this phenomenon had not been discussed by psychologists of the day, he set out to describe his observations using the classical formalization of Buridan's ass. Lamport initially failed to have this paper published in various scientific journals, being rejected on grounds of superficiality. It wasn't until 2011, when a reader suggested he resubmit to Foundations of Physics, that the paper was eventually published.

    > Those familiar with the works of Lamport know him as a logician, his life's work has pushed forward the state of the art in areas of mutual exclusion and distributed systems probably more than any other, and so reading Buridan's Principle might strike us as a bit odd, or even obscure. We're in unfamiliar territory with Lamport. Nonetheless, in this paper, Lamport's casual observations lead him to bridge the gap between the humanities and the sciences, providing us readers with what appears to be a universal law of nature: Buridan's Principle. 

    > [0] http://research.microsoft.com/en-us/um/people/lamport/pubs/glitch.pdf

### 8. 인출 체크포인트

- [ ] ‘Physics’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Physics’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Physics’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/physics/README.md#L1` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/physics/README.md

---

## README

- **ID**: `paper.readme-kjgo` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: README Robotics, Adaptive Road Following

### 1. 한 줄 핵심 정의

Adaptive Road Following using Self-Supervised Learning and Reverse Optical Flow

### 2. 왜 필요한가

‘README’은(는) papers-we-love/papers-we-love의 `robotics/README.md` 원문 “README”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

Robotics
====

[Adaptive Road Following using Self-Supervised Learning and Reverse Optical Flow](http://www.roboticsproceedings.org/rss01/p36.pdf)

[DP-SLAM: Fast, Robust Simultaneous Localization and Mapping Without Predetermined Landmarks](http://people.ee.duke.edu/~lcarin/Lihan4.21.06a.pdf)

[The Dynamic Window Approach to Collision Avoidance](https://www.ri.cmu.edu/pub_files/pub1/fox_dieter_1997_1/fox_dieter_1997_1.pdf)

[Online Trajectory Generation: Basic Concepts for Instantaneous Reactions to Unforeseen Events](http://ieeexplore.ieee.org/xpl/freeabs_all.jsp?arnumber=5350749)

[Probabilistic Roadmaps for Path Planning in High-Dimensional Configuration Spaces](https://www.cs.cmu.edu/~./motionplanning/papers/sbp_papers/PRM/prmbasic_01.pdf)

[Rapidly-Exploring Random Trees: A New Tool for Path Planning](http://msl.cs.uiuc.edu/~lavalle/papers/Lav98c.pdf)

[RGB-D Mapping: Using Depth Cameras for Dense 3D Modeling of Indoor Environments](https://rse-lab.cs.washington.edu/postscripts/3d-mapping-iser-10-final.pdf)



Reasoning for the new papers:

The dynamic window approach to collision avoidance is an influential
paper for mobile robots. The method is based on a robot's dynamics
rather than higher-level representations of a robot and/or obstacles in
an environment.

The PRM and RRT algorithms are two seminal papers in robot motion
planning. The problem of motion planning scales exponentially with the
degrees of freedom a robot has and the degrees of freedom the obstacles
in an environment have. Thus, planning with high degrees of freedom leads to many problems
such as incompleteness and extremely slow speed. The PRM method was the first to
propose a sampling-based strategy to deal with motion planning and
created a practical method for offline planning of robot manipulators.
The RRT method modified PRM by using a tree structure rather than a
graph so that non-holonomic and other constraints could be considered
when planning.

The Instantaneous Trajectory Generation method is relatively new, but
very important. It allows for extremely fast trajectory generation for
robots of high degrees of freedom (motion states generated within 1
millisecond). It has been used to implement robot sword fighting and
other activities that require fast reaction-based planning. The author
started a business based simply on the work and has shown the
algorithm's success in many robot applications.

> 보강 출처: papers-we-love/papers-we-love/temporal_data/README.md

Important papers relating to temporal data

Temporal date models the history of things that change over time.
Often users track two histories at once: the history of the thing out in the world ("application time" or "valid time")
and the history of the database itself ("system time" or "transaction time").
This is called bi-temporal data.

Temporal data differs from time-series data.
Whereas time-series data has one timestamp per record and typically records *events*,
temporal data has two timestamps per record---start and end time---and typically records *versions*.

Some ways to handle temporal data have been standardized in SQL:2011, but much work remains to be done.

The included documents are:

* [:scroll:](https://www.zora.uzh.ch/id/eprint/62963/1/p433-dignos.pdf) [Temporal Alignment](https://www.zora.uzh.ch/id/eprint/62963/) - Anton Dignös, Michael H. Böhlen, and Johann Gamper

  In order to process interval timestamped data, the sequenced semantics has been proposed.
  This paper presents a relational algebra solution that provides native support for the three properties of the sequenced semantics:
  snapshot reducibility, extended snapshot reducibility, and change preservation.
  We introduce two temporal primitives, *temporal splitter* and *temporal aligner*,
  and define rules that use these primitives to reduce the operators of a temporal algebra to their nontemporal counterparts.
  Our solution supports the three properties of the sequenced semantics through *interval adjustment* and *timestamp propagation*.
  We have implemented the temporal primitives and reduction rules in the kernel of PostgreSQL
  to get native database support for processing interval timestamped data.
  The support is comprehensive and includes outer joins, anti-joins, and aggregations
  with predicates and functions over the time intervals of argument relations.
  The implementation and empirical evaluation confirms effectiveness and scalability of our solution
  that leverages existing database query optimization techniques.

> 보강 출처: papers-we-love/papers-we-love/time_series/README.md

Important papers relating to time-series data

Time-series data presents specific but very common problems for efficient 
analysis, resulting in the need for columnar data stores and iterative 
one-pass processing.

The included documents are:

* [:scroll:](https://github.com/papers-we-love/papers-we-love/blob/main/time_series/operators-on-inhomogeneous-time-series.pdf) [Operators on Inhomogeneous Time Series](http://papers.ssrn.com/sol3/papers.cfm?abstract_id=208278)  - Gilles O. Zumbach and Ulrich A. Müller

  We present a toolbox to compute and extract information from
  inhomogeneous (i.e. unequally spaced) time series. The toolbox
  contains a large set of operators, mapping from the space of
  inhomogeneous time series to itself.

  These operators are computationally efficient (time and memory-wise)
  and suitable for stochastic processes. This makes them attractive for
  processing high-frequency data in finance and other fields. Using a
  basic set of operators, we easily construct more powerful combined
  operators which cover a wide set of typical applications.

* [:scroll:](https://github.com/papers-we-love/papers-we-love/blob/main/time_series/ts-asap.pdf)
  [ASAP: Automatic Smoothing for Attention Prioritization in Streaming Time Series Visualization](https://arxiv.org/abs/1703.00983)  - Kexin Rong, Peter Bailis

  Time Series smoothing method to better prioritize attention in time series
  exploration and monitoring visualizations, smooth the time series as much as
  possible to remove noise while still retaining large-scale structure. We
  develop a new technique for automatically smoothing streaming time series
  that adaptively optimizes this trade-off between noise reduction (i.e.,
  variance) and outlier retention (i.e., kurtosis).

### 8. 인출 체크포인트

- [ ] ‘README’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘README’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘README’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/robotics/README.md#L1` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/robotics/README.md
- `papers-we-love/papers-we-love/temporal_data/README.md#L1` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/temporal_data/README.md
- `papers-we-love/papers-we-love/time_series/README.md#L1` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/time_series/README.md

---

## Software Engineering

- **ID**: `paper.software-engineering-1632` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Software Engineering, Studying Attitudes

### 1. 한 줄 핵심 정의

Studying Attitudes and Social Norms in Agile Software Development (2019) by Lucas Gren This paper reviews research on attitudes and social norms and connect it to the agile software development context. Author proposes additional theories from social psychology that would most certainly be useful for further sense-making of human factors-related research on agile teams.

### 2. 왜 필요한가

‘Software Engineering’은(는) papers-we-love/papers-we-love의 `software_engineering_orgs/README.md` 원문 “Software Engineering Organizations > Software Engineering”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

* [Studying Attitudes and Social Norms in Agile Software Development (2019)](https://arxiv.org/pdf/1904.09225.pdf) by Lucas Gren
    > This paper reviews research on attitudes and social norms and connect it to the agile software development context. Author proposes additional theories from social psychology that would most certainly be useful for further sense-making of human factors-related research on agile teams.

* [Happiness and the productivity of software engineers (2019)](https://arxiv.org/pdf/1904.08239) by Daniel Graziotin & Fabian Fagerholm
    > This paper provides an overview of studies on the happiness of software developers. You will learn why it is important to make software developers happy, how happy they really are, what makes them unhappy, and what is expected for their productivity while developing software.

* [Why Software Projects need Heroes (Lessons Learned from 1100+ Projects) (2019)](https://arxiv.org/pdf/1904.09954.pdf) by Suvodeep Majumder, Joymallya Chakraborty, Amritanshu Agrawal & Tim Menzies
    > This paper explores the effect of having heroes in projects, from a code quality perspective. Authors identify the hero developers of 1100+ open source GitHub projects. Based on the analysis, they find the majority of all projects are *"hero" projects* and commits from *hero developers* (who contribute the most code) result in far fewer bugs than other developers -- which is contrary to the literature.

### 8. 인출 체크포인트

- [ ] ‘Software Engineering’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Software Engineering’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Software Engineering’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/software_engineering_orgs/README.md#L5` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/software_engineering_orgs/README.md

---

## MapReduce: 대규모 데이터 처리 모델

- **ID**: `paper.mapreduce` · **난이도**: ★★★★☆ · **빈출**: 5/5 · **품질**: curated
- **English**: MapReduce, Map, Shuffle, Reduce, Combiner, Straggler

### 1. 한 줄 핵심 정의

MapReduce는 대규모 데이터를 map(키-값 생성) → shuffle(키별 그룹화) → reduce(집계)로 나눠 수천 대의 머신에서 병렬 처리하고, 실패한 태스크를 재실행해 내결함성을 얻는 프로그래밍 모델이다.

### 2. 왜 필요한가

데이터가 단일 머신을 넘어서면 “어떻게 분할하고, 어떻게 실패를 견디고, 어떻게 네트워크를 덜 쓰는가”가 핵심이 된다. MapReduce는 이 복잡성을 런타임에 숨기고, 사용자는 map/reduce 함수만 작성하게 해 준다.

### 3. 내부 동작 메커니즘

1. **입력 분할**: 입력을 보통 64MB 블록 단위로 나눠 map 태스크에 할당한다. 데이터 지역성(같은 머신의 블록)을 활용한다.
2. **Map**: 각 레코드를 `(k1, v1) → [(k2, v2)]`로 변환한다. 중간 결과는 로컬 디스크에 파티션별로 기록된다.
3. **Shuffle**: 파티션 함수 `hash(k2) mod R`로 reduce 태스크를 정하고, 네트워크로 중간 결과를 전송한다. 정렬·그룹화로 같은 키가 한 reduce로 모인다.
4. **Combine**: map 측에서 같은 키의 값을 미리 집계해 네트워크 전송량을 줄인다. 단, 연산이 결합법칙/교환법칙을 만족해야 한다.
5. **Reduce**: 키별 값 리스트를 집계해 최종 출력을 만든다.
6. **내결함성**: map 태스크가 죽으면 재실행하고, reduce는 완료된 map 결과를 다시 읽는다. 느린 머신의 straggler는 speculative execution으로 중복 실행한다.

### 4. 비교와 트레이드오프

| 구성 | 역할 | 네트워크 비용 | 실패 처리 |
| :--- | :--- | :--- | :--- |
| Map | 레코드 변환 | 낮음(로컬) | 재실행 |
| Combine | map 측 사전 집계 | 감소 | 없음(최적화) |
| Shuffle | 키별 파티션 전송 | 큼 | 재전송 |
| Reduce | 키별 집계 | 입력 수신 | 재실행 |
| Master | 스케줄·상태 | 제어만 | 재스케줄 |

### 5. 코드 예시

```text
map(doc):
  for word in doc.split():
    emit(word, 1)

combine(word, values):
  emit(word, sum(values))

reduce(word, values):
  emit(word, sum(values))
```

“단어 수 세기”에서 combine이 없으면 같은 단어의 1이 모두 네트워크로 전송된다.

### 6. 흔한 오개념

- **오개념**: MapReduce는 실시간 저지연 처리에 적합하다.
  - **실제**: 배치 지향이며 중간 결과를 디스크에 쓰고 shuffle 네트워크 비용이 크다. 저지연 스트리밍에는 Spark/Flink/스토리지 엔진이 더 적합하다.
- **오개념**: Combine은 항상 적용할 수 있다.
  - **실제**: 평균처럼 결합법칙이 성립하지 않는 연산은 단순 combine이 불가능하다. (sum, count) 쌍을 유지하는 식으로 설계해야 한다.
- **오개념**: Task 실패 시 전체 job을 처음부터 다시 실행한다.
  - **실제**: 완료된 map 결과는 유지되고 실패한 태스크만 재실행한다. 다만 reduce가 map 출력을 잃으면 해당 map을 다시 실행할 수 있다.

### 7. 엣지 케이스

- 데이터 skew로 특정 reduce 키에 값이 몰리면 파티션 함수를 바꾸거나 salting을 적용한다.
- Speculative execution은 클러스터 자원을 낭비할 수 있어 튜닝이 필요하다.
- map 출력이 큰 job은 디스크 I/O가 병목이 된다.

### 8. 인출 체크포인트

- [ ] map/shuffle/reduce의 데이터 흐름을 순서대로 설명했는가
- [ ] combiner가 네트워크 비용을 줄이는 조건을 설명했는가
- [ ] 태스크 실패와 straggler 대응을 설명했는가
- [ ] 배치 모델의 한계(지연, 디스크)를 설명했는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/distributed_systems/map-reduce.md` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/distributed_systems/map-reduce.md

---

## Bigtable: 희소 정렬 분산 맵

- **ID**: `paper.bigtable` · **난이도**: ★★★★☆ · **빈출**: 4/5 · **품질**: curated
- **English**: Bigtable, Sparse Sorted Map, Column Family, Tablet, SSTable, Chubby

### 1. 한 줄 핵심 정의

Bigtable은 로우 키 기준으로 정렬된 희소·분산·다차원 맵으로, 데이터를 tablet으로 나눠 GFS에 SSTable 형태로 저장하고 Chubby로 메타데이터와 리더를 조정하는 NoSQL 저장소다.

### 2. 왜 필요한가

웹 규모 데이터는 스키마가 유연하고 로우 키 범위 스캔이 중요하다. Bigtable은 “행 키 정렬 + 컬럼 패밀리 + 타임스탬프 버전”이라는 단순한 모델로 높은 처리량과 범위 질의를 제공하며, HBase·Cassandra의 사상적 기반이 되었다.

### 3. 내부 동작 메커니즘

1. **데이터 모델**: `(row, column, timestamp) → value`. 로우는 사전순 정렬되고, 컬럼은 `family:qualifier`로 묶인다. 값은 여러 타임스탬프 버전을 가질 수 있다.
2. **Tablet**: 테이블을 로우 키 범위로 수평 분할한 단위다. 각 tablet은 하나의 서버가 서빙하고, 크기가 커지면 split된다.
3. **저장 형식**: 메모리의 memtable + 디스크의 SSTable(정렬된 불변 파일). 쓰기는 로그에 append 후 memtable에 반영하고, flush 시 SSTable이 된다. 읽기는 memtable + SSTable 병합.
4. **메타데이터**: Chubby가 루트 tablet 위치·서버 leases·스키마를 조정한다. METADATA tablet이 실제 tablet 위치를 가리킨다.
5. **압축/필터**: SSTable 블록 압축과 Bloom filter로 불필요한 디스크 읽기를 줄인다.
6. **일관성**: 단일 로우 원자성, tablet 단위 복제/복구. 다중 로우 트랜잭션은 제공하지 않는다.

### 4. 비교와 트레이드오프

| 구성 | 역할 | 특징 |
| :--- | :--- | :--- |
| Row key | 정렬·분할 기준 | 범위 스캔 최적 |
| Column family | 컬럼 묶음·저장 단위 | 미리 정의 |
| Timestamp | 버전 | GC 정책 필요 |
| Tablet | 로우 범위 샤드 | split/merge |
| SSTable | 불변 정렬 파일 | 압축·Bloom |
| Chubby | 조정·리더 election | 강한 일관성 |

### 5. 코드 예시

```text
row: user#123
  info:name      @t3 = "kim"
  info:email     @t2 = "kim@example.com"
  stats:visits   @t1 = "42"

row key 정렬 → user#100, user#123, user#200 범위 스캔
```

### 6. 흔한 오개념

- **오개념**: Bigtable은 관계형 조인과 다중 행 트랜잭션을 지원한다.
  - **실제**: 단일 로우 원자성만 제공하며 조인·다중 로우 트랜잭션은 없다. 애플리케이션이 데이터 모델을 비정규화해 설계해야 한다.
- **오개념**: 로우 키 순서는 성능과 무관하다.
  - **실제**: 로우 키가 정렬 기준이자 tablet 분할 기준이다. 핫스팟을 피하려면 키 설계(해시 prefix, 시간 역순 등)가 중요하다.
- **오개념**: SSTable은 수정 가능한 파일이다.
  - **실제**: SSTable은 불변이다. 업데이트는 새 버전을 append하고 compaction으로 병합한다. LSM-tree 계열의 공통 특성이다.

### 7. 엣지 케이스

- 로우 키가 순차 증가하면 마지막 tablet에 쓰기가 몰리는 hot spot이 발생한다.
- 컬럼 패밀리 수가 많으면 compaction 비용이 커진다.
- 타임스탬프 버전은 GC 정책을 정하지 않으면 저장량이 폭증한다.

### 8. 인출 체크포인트

- [ ] Bigtable의 데이터 모델(row/column/timestamp)을 설명했는가
- [ ] tablet과 SSTable의 관계를 설명했는가
- [ ] 로우 키 정렬이 범위 스캔과 핫스팟에 미치는 영향을 설명했는가
- [ ] 단일 로우 원자성의 한계를 설명했는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/distributed_systems/bigtable.md` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/distributed_systems/bigtable.md

---

## GFS: 대규모 분산 파일시스템

- **ID**: `paper.gfs` · **난이도**: ★★★★☆ · **빈출**: 4/5 · **품질**: curated
- **English**: Google File System, Chunk, Chunkserver, Master, Lease, Record Append

### 1. 한 줄 핵심 정의

GFS는 단일 마스터가 메타데이터를 관리하고, 64MB 청크를 여러 chunkserver에 3중 복제하며, lease로 쓰기 순서를 정하고 record append로 대규모 순차 쓰기를 최적화한 분산 파일시스템이다.

### 2. 왜 필요한가

수천 대 머신에서 장애는 일상이고, 파일은 GB~TB 단위다. GFS는 “값싼 하드웨어의 장애를 소프트웨어로 견디고, 큰 순차 I/O를 최적화”하는 설계로 이후 Bigtable·Hadoop HDFS에 큰 영향을 주었다.

### 3. 내부 동작 메커니즘

1. **청크**: 파일을 고정 64MB 청크로 나누고, 각 청크를 3개 chunkserver에 복제한다. 청크 핸들은 마스터가 부여한다.
2. **마스터**: 네임스페이스, 청크→서버 매핑, lease, 가비지 컬렉션을 관리한다. 데이터 경로는 마스터를 거치지 않아 병목을 피한다.
3. **읽기**: 클라이언트가 마스터에서 위치를 받아 chunkserver에서 직접 읽는다. 캐시는 클라이언트가 보관한다.
4. **쓰기/lease**: 마스터가 primary replica에 lease를 부여하고, primary가 secondary에 쓰기 순서를 전파한다. 원자적 append는 record append로 처리한다.
5. **일관성**: 동시 쓰기 영역은 “defined/undefined but consistent/inconsistent”로 완화된 모델을 제공한다. 애플리케이션이 중복·패딩을 감내하도록 설계한다.
6. **복구**: chunkserver 장애 시 복제본을 재복제하고, checksum으로 손상을 감지한다. 마스터는 operation log와 snapshot으로 복구한다.

### 4. 비교와 트레이드오프

| 구성 | 책임 | 병목/한계 |
| :--- | :--- | :--- |
| Master | 메타데이터, lease, 배치 | 단일 마스터 확장성 |
| Chunkserver | 64MB 청크 저장 | 디스크/네트워크 |
| Client | 위치 캐시, 직접 I/O | 캐시 일관성 |
| Lease | 쓰기 순서 보장 | primary 장애 시 재발급 |
| Record Append | 원자적 추가 | 중복/패딩 가능 |

### 5. 코드 예시

```text
파일 /logs/app → 청크 0, 1, 2 ...
청크 1 → [cs-A, cs-B, cs-C] (3 replicas)
쓰기: client → master(lease 위치) → primary(cs-A)
primary: 순서 부여 → cs-B, cs-C 전파 → ack
```

### 6. 흔한 오개념

- **오개념**: GFS는 강한 일관성을 제공한다.
  - **실제**: 동시 쓰기와 failover 상황에서 완화된 일관성 모델을 제공한다. 애플리케이션이 중복 레코드·패딩·undefined 영역을 처리해야 한다.
- **오개념**: 모든 읽기/쓰기가 마스터를 거친다.
  - **실제**: 마스터는 메타데이터와 lease만 관여하고, 실제 데이터는 클라이언트가 chunkserver와 직접 주고받는다.
- **오개념**: 작은 랜덤 쓰기에 최적화되어 있다.
  - **실제**: 큰 순차 읽기·append에 최적화되어 있다. 작은 랜덤 쓰기는 lease·복제·일관성 비용 때문에 비효율적이다.

### 7. 엣지 케이스

- 마스터 메모리는 파일 수·청크 수에 비례해 한계가 된다. 샤딩/멀티 마스터가 필요해진다.
- 느린 chunkserver(straggler)는 tail latency를 키운다.
- 삭제는 즉시 지우지 않고 lazy garbage collection으로 처리한다.

### 8. 인출 체크포인트

- [ ] 마스터와 chunkserver의 역할 분담을 설명했는가
- [ ] lease를 통한 쓰기 순서 보장을 설명했는가
- [ ] 완화된 일관성 모델과 애플리케이션 책임을 설명했는가
- [ ] 큰 순차 I/O 최적화 설계 의도를 설명했는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/distributed_systems/gfs.md` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/distributed_systems/gfs.md

---

## Information Retrieval

- **ID**: `paper.information-retrieval-14f7` · **난이도**: ★★★★☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Information Retrieval Information, Says Wikipedia

### 1. 한 줄 핵심 정의

Information retrieval is the activity of obtaining information resources relevant to an information need from a collection of information resources. (Says Wikipedia).

### 2. 왜 필요한가

‘Information Retrieval’은(는) papers-we-love/papers-we-love의 `information_retrieval/README.md` 원문 “Information Retrieval”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

Information retrieval is the activity of obtaining information resources relevant to an information need from a collection of information resources. (Says Wikipedia).

The included documents are

* [:scroll:](graph_of_word_and_tw_idf.pdf) [Graph of Word and TW-IDF](http://www.lix.polytechnique.fr/~rousseau/papers/rousseau-cikm2013.pdf) - Francois Rousseau & Michalis Vazirgiannis

  The traditional IR system stores term-specific statistics (typically
  a term's frequency in each document - which we call TF) in an index.
  Such a model ignores dependencies between terms and considers a
  document's terms to occur independently of each other (and is aptly
  called the bag-of-words model). In this paper the authors use a
  statistic that uses a graph representation of a document to encode
  dependencies between terms and replace the TF statistic with a new
  TW statistic based on the graph constructed and achieve
  significantly better results that popular existing models. This
  paper won a honorable mention at CIKM 2013.

* [:scroll:](the-pagerank-citation-ranking-bringing-order-to-the-web.pdf) [The PageRank Citation Ranking: Bringing Order to the Web](http://ilpubs.stanford.edu:8090/422/1/1999-66.pdf) - Lawrence Page, Sergey Brin, Rajeev Motwani and Terry Winograd

  This paper introduces the PageRank algorithm, which forms the backbone of
  the present day google search engine. Pagerank operates by assessing the
  number of incoming and outgoing hyper links to a given web page and ranks the
  pages based on the link structure of a page. The authors also implemented
  PageRank on the backrub system (now called the Google Search
  Engine) in the [Anatomy of a Large-Scale Hypertextual Web Search Engine]
  http://infolab.stanford.edu/~backrub/google.html which assigned page ranks to
  every webpage in the world wide web. Google is currently the most commercially
  successful generic search engine in the world.

* [:scroll:](okapi-at-trec3.pdf) [Okapi at TREC3](http://trec.nist.gov/pubs/trec3/papers/city.ps.gz) - Stephen E. Robertson, Steve Walker, Susan Jones, Micheline Hancock-Beaulieu, and Mike Gatford

  This paper introduces the now famous Okapi information retrieval
  framework which introduces the BM25 ranking function for ranked
  retrieval. It is one of the first implementations of the probabilistic
  retrieval frameworks in literature. BM25 is a bag of words retrieval
  function. The IDF(Inverse document frequency) term can be interpreted
  via information theory. If a query q appears in n(q) docs the probability
  of picking a doc randomly and it containing that term :p(q) = n(q) / D,
  where D is the number of documents. The information content based on
  shannon's noisy channel model is = -log(p(q)) = log (D / n(q)). Smoothing
  by adding a constant to both numerator and denominator leads to IDF term
  used in BM25. BM25 has been shown to be one of the best probabilistic
  weighting schemes. While the paper was in postscript form, the committer has
  changed the format to pdf as per guidelines of papers we love via ps2pdf.

* [:scroll:](authoritative-sources-in-a-hyperlinked-environment.pdf) [Authoritative Sources in a Hyperlinked Environment](https://www.cs.cornell.edu/home/kleinber/auth.pdf) - Jon M. Kleinberg

  This paper introduces the **HITS algorithm**, a link analysis algorithm that rates webpages.
  Unlike the more famous page rank algorithm, the hits algorithm makes a distinction between 
  webpage behavior classifies them as hubs and authorities. A page is authoritative 
  (in the sense the page has a large number of  incoming links) or acts as a hub 
  (a directory of sort, which can be measured by the number of outgoing link).
  The hits algorithm computes two scores for a page (authority and hub score) where 
  the algorithm iteratively computes the hub  score as sum of authority scores of 
  outgoing links and authority scores as sum  of hub scores of incoming links until 
  a convergence is attained. These scores can then be used to rank documents. 
  While this algorithm is famous in academia, its not very widely used in the 
  industry (a variant of this algorithm was used by a company called Teoma which was acquired by AskJeeves)

### 8. 인출 체크포인트

- [ ] ‘Information Retrieval’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Information Retrieval’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Information Retrieval’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/information_retrieval/README.md#L1` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/information_retrieval/README.md

---

## Raft: 이해하기 쉬운 합의 알고리즘

- **ID**: `paper.raft` · **난이도**: ★★★★★ · **빈출**: 5/5 · **품질**: curated
- **English**: Raft, Leader Election, Term, Log Replication, Commit Index, Log Matching

### 1. 한 줄 핵심 정의

Raft는 리더 선출, 로그 복제, 안전성의 세 문제로 합의를 분해해, 과반수 쿼럼과 term·로그 인덱스 규칙으로 분산 노드의 상태 기계를 일관되게 복제하는 알고리즘이다.

### 2. 왜 필요한가

분산 시스템에서 여러 노드가 같은 순서로 같은 명령을 적용해야 장애 후에도 상태가 일치한다. Paxos는 강력하지만 이해·구현이 어려워, Raft는 명확한 규칙과 리더 중심 설계로 실무 구현(etcd, Consul, TiKV)을 가능하게 했다.

### 3. 내부 동작 메커니즘

1. **상태**: 모든 노드는 Follower, Candidate, Leader 중 하나다. 시간은 단조 증가하는 term으로 구분한다.
2. **선출**: Follower가 election timeout 동안 heartbeat를 못 받으면 term을 올리고 Candidate가 되어 과반수 투표를 요청한다. 과반수를 얻으면 Leader가 된다. split vote는 랜덤 timeout으로 완화한다.
3. **로그 복제**: Leader가 클라이언트 명령을 로그에 append하고 `AppendEntries`로 follower에 전파한다. 과반수가 저장하면 commit하고 상태 기계에 적용한다.
4. **로그 매칭**: `(term, index)`가 같은 엔트리는 그 앞의 로그도 모두 같다. Leader는 follower의 로그를 덮어써 불일치를 복구한다.
5. **안전성**: Leader는 자신의 term에서 commit된 엔트리만 commit 후보로 삼고, 선거 제한으로 로그가 뒤처진 후보는 당선되기 어렵다.
6. **멤버 변경**: joint consensus 또는 single-server 변경으로 과반수 안전성을 유지한다.

### 4. 비교와 트레이드오프

| 역할 | 책임 | 핵심 규칙 |
| :--- | :--- | :--- |
| Follower | 수동 복제 | heartbeat 대기 |
| Candidate | 선출 요청 | 과반수 필요 |
| Leader | 로그 append/전파 | term당 1명 |
| Term | 논리 시간 | 높은 term 우선 |
| Commit index | 적용 지점 | 과반수 저장 |
| Log matching | 일관성 | term+index 동일 → prefix 동일 |

### 5. 코드 예시

```text
Leader(term=5) log: [1,2,3,4]
Follower log:       [1,2,9]
AppendEntries(prev=2, entries=[3,4]) → follower가 9를 덮어씀
과반수 ack → commit index 4 → 상태 기계 적용
```

### 6. 흔한 오개념

- **오개념**: Raft는 리더가 있으므로 단일 장애점이다.
  - **실제**: 리더 장애 시 election timeout 후 새 리더를 선출한다. 다만 선출 동안 쓰기 지연이 발생한다. 읽기는 리더 확인/lease로 일관성을 유지한다.
- **오개념**: 과반수 저장 없이도 commit할 수 있다.
  - **실제**: 과반수 쿼럼이 저장해야 commit한다. 그래야 리더 교체 후에도 해당 엔트리가 살아남을 가능성이 보장된다.
- **오개념**: term이 높으면 로그도 최신이다.
  - **실제**: term이 높아도 로그가 짧을 수 있다. 선거 제한은 “후보의 마지막 로그가 적어도 유권자만큼 최신”일 것을 요구한다.

### 7. 엣지 케이스

- 네트워크 분할에서 소수파 리더는 commit하지 못하고, 새 리더가 선출되면 이전 미커밋 엔트리는 덮어써질 수 있다.
- PreVote/CheckQuorum은 불안정한 네트워크에서 불필요한 선거를 줄인다.
- 멤버 변경 중 과반수 계산을 잘못하면 split-brain 위험이 생긴다.

### 8. 인출 체크포인트

- [ ] Raft의 세 하위 문제(선출, 복제, 안전성)를 설명했는가
- [ ] 과반수 쿼럼과 commit 조건을 설명했는가
- [ ] 로그 매칭 속성과 불일치 복구를 설명했는가
- [ ] 리더 장애 시 동작과 선거 제한을 설명했는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/distributed_systems/raft.md` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/distributed_systems/raft.md

---

## Dynamo: 고가용성 키-값 저장소

- **ID**: `paper.dynamo` · **난이도**: ★★★★★ · **빈출**: 4/5 · **품질**: curated
- **English**: Dynamo, Consistent Hashing, Vector Clock, Sloppy Quorum, Hinted Handoff, Merkle Tree

### 1. 한 줄 핵심 정의

Dynamo는 일관된 해싱으로 키를 노드에 분산하고, 벡터 클록으로 인과 관계를 추적하며, sloppy quorum·hinted handoff·Merkle tree anti-entropy로 항상 쓰기 가능한 AP 저장소를 구현한다.

### 2. 왜 필요한가

장바구니처럼 “쓰기 실패보다는 항상 받아들이고 나중에 조정”이 중요한 워크로드가 있다. Dynamo는 CAP에서 가용성과 파티션 내성을 우선하는 eventual consistency 설계의 교과서다.

### 3. 내부 동작 메커니즘

1. **일관된 해싱**: 키의 해시를 링에 매핑하고, 시계 방향으로 다음 N개 노드에 복제한다. 가상 노드(vnode)로 부하를 균등화한다.
2. **벡터 클록**: 각 버전에 `(node, counter)`를 붙여 인과 관계를 판단한다. 동시 버전은 충돌로 남기고 애플리케이션이 병합한다.
3. **Quorum**: `R + W > N`이면 읽기/쓰기 쿼럼이 겹쳐 최신 버전을 볼 가능성이 높다. Dynamo는 `W=1` 같은 sloppy quorum도 허용한다.
4. **Hinted handoff**: 장애 노드 대신 다른 노드가 임시로 쓰기를 받고, 복구되면 전달한다.
5. **Anti-entropy**: Merkle tree로 replica 간 차이를 효율적으로 찾아 동기화한다.
6. **Gossip**: 노드 멤버십과 장애를 gossip으로 전파한다.

### 4. 비교와 트레이드오프

| 기법 | 해결 문제 | 비용/한계 |
| :--- | :--- | :--- |
| Consistent hashing | 키 분산·노드 추가 |
| Vnode | 부하 균등 | 메타데이터 증가 |
| Vector clock | 인과 관계 | 버전 폭증 |
| Sloppy quorum | 가용성 | 일관성 약화 |
| Hinted handoff | 일시 장애 | 전달 지연 |
| Merkle tree | replica 차이 | 트리 유지 비용 |

### 5. 코드 예시

```text
N=3, R=2, W=2 → R+W=4 > N=3 (쿼럼 겹침)
쓰기: coordinator → replica A, B (C는 다운)
A는 C 대신 hinted replica로 저장 → C 복구 시 전달
읽기: A, B에서 버전 수집 → 벡터 클록으로 인과 비교
```

### 6. 흔한 오개념

- **오개념**: Dynamo는 강한 일관성을 제공한다.
  - **실제**: 가용성과 파티션 내성을 우선하는 eventual consistency 모델이다. 충돌 버전을 애플리케이션이 병합해야 한다.
- **오개념**: 벡터 클록은 전역 시간 순서를 제공한다.
  - **실제**: 인과 관계만 판단한다. 동시 이벤트는 순서를 정하지 않으므로 충돌 해결은 별도 정책(Last-Write-Wins, CRDT, 앱 병합)이 필요하다.
- **오개념**: 일관된 해싱은 노드 추가 시 모든 키를 재배치한다.
  - **실제**: 링에서 인접한 키만 이동하므로 평균적으로 `K/N`만 재배치된다. vnode를 쓰면 균등성이 좋아진다.

### 7. 엣지 케이스

- 벡터 클록이 커지면 버전 수가 폭증해 저장·전송 비용이 커진다. 주기적 pruning이 필요하다.
- Sloppy quorum은 장애 중에도 쓰기를 받지만, 읽기 시 최신 버전을 못 볼 수 있다.
- Merkle tree는 키 범위별로 유지해야 하며, 범위가 바뀌면 재구축 비용이 발생한다.

### 8. 인출 체크포인트

- [ ] 일관된 해싱과 vnode의 역할을 설명했는가
- [ ] 벡터 클록이 인과 관계만 판단함을 설명했는가
- [ ] sloppy quorum과 hinted handoff의 가용성/일관성 트레이드오프를 설명했는가
- [ ] Merkle tree anti-entropy의 목적을 설명했는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/distributed_systems/dynamo.md` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/distributed_systems/dynamo.md

---

## Paxos: 분산 합의의 원형

- **ID**: `paper.paxos` · **난이도**: ★★★★★ · **빈출**: 4/5 · **품질**: curated
- **English**: Paxos, Proposer, Acceptor, Learner, Quorum, Multi-Paxos

### 1. 한 줄 핵심 정의

Paxos는 제안자(Proposer)·수락자(Acceptor)·학습자(Learner) 역할과 과반수 쿼럼의 2단계(Prepare/Accept)로, 일부 노드 장애에도 하나의 값에 합의하게 하는 분산 합의 알고리즘이다.

### 2. 왜 필요한가

복제 상태 기계, 분산 락, 리더 선출의 핵심은 “여러 노드가 하나의 값/순서에 동의”하는 것이다. Paxos는 이 문제의 안전성 증명과 한계를 이해하는 기준점이며, Raft·Zab·Spanner의 이론적 토대다.

### 3. 내부 동작 메커니즘

1. **역할**: Proposer가 값을 제안하고, Acceptor가 투표하며, Learner가 결정된 값을 학습한다. 한 노드가 여러 역할을 겸할 수 있다.
2. **Prepare 단계**: Proposer가 `(n)`을 보내면 Acceptor는 `n`보다 큰 제안만 약속하고, 이미 수락한 값이 있으면 함께 반환한다.
3. **Accept 단계**: Proposer가 과반수의 약속을 받으면 `(n, value)`를 제안한다. Acceptor는 약속을 깨지 않는 선에서 수락한다. 과반수가 수락하면 결정된다.
4. **안전성**: 두 개의 서로 다른 값이 결정될 수 없도록, 과반수 교집합과 “더 높은 제안 번호” 규칙을 사용한다.
5. **Liveness**: 두 Proposer가 번갈아 더 높은 번호를 내면 livelock이 발생할 수 있다. 랜덤 백오프나 리더( distinguished proposer)로 완화한다.
6. **Multi-Paxos**: 리더를 선출해 Prepare를 생략하고 연속된 로그 슬롯에 Accept만 반복해 처리량을 높인다.

### 4. 비교와 트레이드오프

| 단계 | 메시지 | 목적 |
| :--- | :--- | :--- |
| Prepare | `(n)` | 더 높은 번호 약속, 기수락 값 수집 |
| Promise | `(n, accepted?)` | 이전 제안 차단 |
| Accept | `(n, value)` | 값 수락 요청 |
| Accepted | `(n)` | 과반수 확인 |
| Learn | 결정 값 전파 | 상태 기계 적용 |
| Multi-Paxos | 리더 + 연속 슬롯 | 처리량 향상 |

### 5. 코드 예시

```text
Proposer A: Prepare(5) → 과반수 Promise
Proposer B: Prepare(6) → 과반수 Promise (A보다 높음)
A: Accept(5, X) → Acceptor는 6을 약속했으므로 거부
B: Accept(6, Y) → 과반수 Accepted → Y 결정
A는 Y를 학습하고 재시도
```

### 6. 흔한 오개념

- **오개념**: Paxos는 리더가 없어도 항상 빠르게 결정된다.
  - **실제**: 안전성은 보장하지만 경쟁하는 Proposer가 많으면 livelock으로 지연될 수 있다. Multi-Paxos는 리더로 이 문제를 완화한다.
- **오개념**: 과반수가 아니라 모든 Acceptor가 동의해야 한다.
  - **실제**: 과반수 쿼럼이면 충분하다. 모든 노드를 요구하면 가용성이 떨어지고, 한 노드 장애로 진행이 막힌다.
- **오개념**: Paxos는 로그 순서까지 자동으로 정해 준다.
  - **실제**: 기본 Paxos는 단일 값 합의다. 연속된 로그/명령 순서는 Multi-Paxos의 슬롯 설계가 필요하다.

### 7. 엣지 케이스

- 네트워크 분할에서 과반수가 없는 쪽은 결정을 진행할 수 없다(가용성 희생).
- Acceptor의 영속 저장이 깨지면 안전성이 위협받으므로 fsync가 중요하다.
- 구성 변경 중 쿼럼이 겹치지 않으면 두 결정이 생길 수 있어 joint configuration이 필요하다.

### 8. 인출 체크포인트

- [ ] Prepare/Accept 2단계와 과반수 역할을 설명했는가
- [ ] 더 높은 제안 번호 규칙이 안전성을 지키는 이유를 설명했는가
- [ ] livelock과 Multi-Paxos 리더의 필요성을 설명했는가
- [ ] 단일 값 합의와 로그 복제의 차이를 설명했는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/distributed_systems/paxos.md` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/distributed_systems/paxos.md

---

## Spanner: TrueTime과 외부 일관성

- **ID**: `paper.spanner` · **난이도**: ★★★★★ · **빈출**: 4/5 · **품질**: curated
- **English**: Spanner, TrueTime, Externally Consistent, Paxos Group, Two-Phase Commit

### 1. 한 줄 핵심 정의

Spanner는 TrueTime API가 제공하는 불확실성 구간을 이용해 전 세계 분산 데이터베이스에서 외부 일관성(linearizability) 있는 트랜잭션과 스냅샷 읽기를 구현한다.

### 2. 왜 필요한가

지리적으로 분산된 DB에서 “내가 쓴 값을 다음 읽기에서 반드시 본다”를 보장하려면 시계 오차를 다뤄야 한다. Spanner는 시계 불확실성을 숨기지 않고 트랜잭션 대기로 흡수해 강한 일관성을 달성하는 설계를 보여 준다.

### 3. 내부 동작 메커니즘

1. **TrueTime**: `TT.now()`가 `[earliest, latest]` 구간을 반환한다. GPS/원자시계로 구간을 작게 유지하고, `TT.after(t)`로 “t가 확실히 과거”인지 확인한다.
2. **Paxos 그룹**: 데이터를 tablet으로 나누고 각 tablet을 Paxos 복제 그룹으로 관리한다. 리더가 쓰기를 조정한다.
3. **읽기-쓰기 트랜잭션**: 여러 Paxos 그룹에 걸치면 2PC를 사용한다. 커밋 타임스탬프 `s = TT.now().latest`를 정하고, `TT.after(s)`가 true가 될 때까지 기다린 뒤 커밋을 노출한다(commit-wait).
4. **외부 일관성**: 커밋 대기로 인해 이후 시작하는 트랜잭션은 반드시 `s` 이후 시간을 가지므로, 인과 순서가 전 세계적으로 보장된다.
5. **스냅샷 읽기**: `s` 시점의 consistent snapshot을 읽을 수 있어 잠금 없는 읽기와 백업이 가능하다.
6. **비용**: commit-wait 지연(수 ms~수십 ms)과 시계 인프라 비용을 지불한다.

### 4. 비교와 트레이드오프

| 기능 | 구현 | 트레이드오프 |
| :--- | :--- | :--- |
| 단일 tablet 쓰기 | Paxos 리더 | 리더 장애 시 선출 |
| 다중 tablet 쓰기 | 2PC + Paxos | 조정자 장애 복구 |
| 외부 일관성 | TrueTime + commit-wait | 지연 증가 |
| 스냅샷 읽기 | 타임스탬프 | 오래된 스냅샷 GC |
| 글로벌 순서 | 시계 구간 | 인프라 의존 |

### 5. 코드 예시

```text
TT.now() = [100, 107]  // 7ms 불확실성
commit timestamp s = 107
TT.after(107)가 true가 될 때까지 대기 (약 7ms)
→ 이후 트랜잭션은 s보다 큰 타임스탬프를 받음
→ “쓴 뒤 읽으면 반드시 보인다” 보장
```

### 6. 흔한 오개념

- **오개념**: Spanner는 시계가 완벽히 동기화되어 있어 강한 일관성을 얻는다.
  - **실제**: 시계는 여전히 오차가 있다. TrueTime이 오차 구간을 명시하고, commit-wait로 그 구간을 기다려 안전성을 얻는다.
- **오개념**: Spanner는 CAP에서 CA다.
  - **실제**: 네트워크 분할 시 일관성과 가용성 중 일관성을 선택하는 CP 계열이다. 분할된 소수 쪽은 쓰기를 진행할 수 없다.
- **오개념**: 모든 읽기가 commit-wait 지연을 겪는다.
  - **실제**: 쓰기 커밋 경로가 주로 지연을 겪고, 읽기는 스냅샷/리더 읽기로 지연을 줄일 수 있다. 트랜잭션 특성에 따라 비용이 다르다.

### 7. 엣지 케이스

- TrueTime 구간이 커지면 commit-wait가 길어져 처리량이 떨어진다.
- 2PC 조정자 장애 시 참여자가 락을 오래 잡을 수 있어 복구 설계가 중요하다.
- 글로벌 스냅샷은 오래된 버전 GC 정책과 충돌할 수 있다.

### 8. 인출 체크포인트

- [ ] TrueTime의 불확실성 구간과 commit-wait를 설명했는가
- [ ] Paxos 그룹과 2PC의 역할 분담을 설명했는가
- [ ] 외부 일관성과 인과 순서의 관계를 설명했는가
- [ ] 지연·인프라 비용 트레이드오프를 설명했는가

### 9. 원문 근거

- `papers-we-love/papers-we-love/distributed_systems/spanner.md` — https://github.com/papers-we-love/papers-we-love/blob/HEAD/distributed_systems/spanner.md

---
