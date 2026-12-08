# 컴퓨터 구조 & 운영체제

> 자동 컴파일된 도메인 백과사전입니다. 원자 카드 77개 · 2026-12-08

## 목차

1. [프로세스와 스레드의 차이](#프로세스와-스레드의-차이)
2. [各层作用及协议](#topic)
3. [基本概念](#topic)
4. [其他算法](#topic)
5. [常用 SQL 操作](#sql)
6. [常用数据模型](#topic)
7. [容器（containers） — map](#containers-map)
8. [后台/服务器](#topic)
9. [内存、栈、堆](#topic)
10. [并发控制](#topic)
11. [桌面客户端](#topic)
12. [虚函数、纯虚函数](#topic)
13. [C++11 编译 — 物理层](#c-11)
14. [C++11 编译 — 虚继承](#c-11)
15. [forward\list](#forward-list)
16. [Game suggestion app — 설계 요구사항](#game-suggestion-app-설계-요구사항)
17. [Image Scanner — 설계 요구사항](#image-scanner-설계-요구사항)
18. [Name generation using Recurrent Neural Networks — 설계 요구사항](#name-generation-using-recurrent-neural-networks-설계-요구사항)
19. [Random-Number-Generator — 설계 요구사항](#random-number-generator-설계-요구사항)
20. [STL 算法](#stl)
21. [this 指针](#this)
22. [교착 상태의 4가지 필요 조건과 해결 전략](#교착-상태의-4가지-필요-조건과-해결-전략)
23. [시스템 콜과 사용자/커널 모드](#시스템-콜과-사용자-커널-모드)
24. [컨텍스트 스위치 비용](#컨텍스트-스위치-비용)
25. [페이지 폴트와 스래싱](#페이지-폴트와-스래싱)
26. [CPU 스케줄링과 CFS](#cpu-스케줄링과-cfs)
27. [编译器扩展与标准对齐控制](#topic)
28. [虚析构函数](#topic)
29. [array](#array)
30. [Bin2Dec — 설계 요구사항](#bin2dec-설계-요구사항)
31. [Calculator — 설계 요구사항](#calculator-설계-요구사항)
32. [Card-Memory-Game — 설계 요구사항](#card-memory-game-설계-요구사항)
33. [Chat App — 설계 요구사항](#chat-app-설계-요구사항)
34. [Christmas Lights — 설계 요구사항](#christmas-lights-설계-요구사항)
35. [ColorCycle — 설계 요구사항](#colorcycle-설계-요구사항)
36. [CSV2JSON — 설계 요구사항](#csv2json-설계-요구사항)
37. [Currency Converter — 설계 요구사항](#currency-converter-설계-요구사항)
38. [deque](#deque)
39. [Dollars To Cents — 설계 요구사항](#dollars-to-cents-설계-요구사항)
40. [Elevator — 설계 요구사항](#elevator-설계-요구사항)
41. [extern 与 extern "C"](#extern-extern-c)
42. [FlashCards — 설계 요구사항](#flashcards-설계-요구사항)
43. [Hello — 설계 요구사항](#hello-설계-요구사항)
44. [JSON2CSV — 설계 요구사항](#json2csv-설계-요구사항)
45. [Kudo's Slackbot — 설계 요구사항](#kudo-s-slackbot-설계-요구사항)
46. [More Effective c++](#more-effective-c)
47. [NASA Exoplanet Query — 설계 요구사항](#nasa-exoplanet-query-설계-요구사항)
48. [Pearson Regression — 설계 요구사항](#pearson-regression-설계-요구사항)
49. [Product Landing Page — 설계 요구사항](#product-landing-page-설계-요구사항)
50. [Quiz App — 설계 요구사항](#quiz-app-설계-요구사항)
51. [Shuffle Card Deck — 설계 요구사항](#shuffle-card-deck-설계-요구사항)
52. [Simple Online Store — 설계 요구사항](#simple-online-store-설계-요구사항)
53. [Slack Archiver — 설계 요구사항](#slack-archiver-설계-요구사항)
54. [Sports Bracket Generator — 설계 요구사항](#sports-bracket-generator-설계-요구사항)
55. [STL — map](#stl-map)
56. [STL 容器](#stl)
57. [StringArt — 설계 요구사항](#stringart-설계-요구사항)
58. [union 联合](#union)
59. [vector](#vector)
60. [volatile](#volatile)
61. [Windows 应用程序入口函数](#windows)
62. [가상 메모리와 페이징](#가상-메모리와-페이징)
63. [CPU 캐시와 지역성(Locality)](#cpu-캐시와-지역성-locality)
64. [Battleship Game Engine — 설계 요구사항](#battleship-game-engine-설계-요구사항)
65. [Bit Masks — 설계 요구사항](#bit-masks-설계-요구사항)
66. [Boole Bots Game — 설계 요구사항](#boole-bots-game-설계-요구사항)
67. [Contribution Tracker — 설계 요구사항](#contribution-tracker-설계-요구사항)
68. [Effective C++](#effective-c)
69. [Flip Art — 설계 요구사항](#flip-art-설계-요구사항)
70. [GitHub Status — 설계 요구사항](#github-status-설계-요구사항)
71. [GitHub Timeline — 설계 요구사항](#github-timeline-설계-요구사항)
72. [GitTweet — 설계 요구사항](#gittweet-설계-요구사항)
73. [Timezone Slackbot - TZ — 설계 요구사항](#timezone-slackbot-tz-설계-요구사항)
74. [Charity Finder — 설계 요구사항](#charity-finder-설계-요구사항)
75. [IOT Mailbox Simulator — 설계 요구사항](#iot-mailbox-simulator-설계-요구사항)
76. [Podcast Directory — 설계 요구사항](#podcast-directory-설계-요구사항)
77. [Your First DB App — 설계 요구사항](#your-first-db-app-설계-요구사항)

---

## 프로세스와 스레드의 차이

- **ID**: `os.process-vs-thread` · **난이도**: ★★☆☆☆ · **빈출**: 5/5 · **품질**: curated
- **English**: Process, Thread, Address Space, PCB, TCB, Shared Memory

### 1. 한 줄 핵심 정의

프로세스는 독립된 가상 주소 공간과 자원을 가진 실행 단위이고, 스레드는 같은 프로세스 안에서 주소 공간·파일 디스크립터를 공유하며 실행 흐름만 분리한 단위다.

### 2. 왜 필요한가

프로세스 경계는 장애 격리와 보안을 제공하지만 생성·전환 비용이 크다. 스레드는 메모리를 공유해 빠르게 협력할 수 있지만 데이터 경쟁과 한 스레드의 크래시가 전체 프로세스를 죽이는 위험이 있다. 두 단위의 비용과 공유 범위를 알아야 동시성 설계를 제대로 선택할 수 있다.

### 3. 내부 동작 메커니즘

1. **프로세스**: 커널이 PCB(Process Control Block)에 PID, 페이지 테이블, 열린 파일, 시그널 상태, 레지스터 문맥을 저장한다. 각 프로세스는 별도의 가상 주소 공간을 가지므로 한 프로세스가 다른 프로세스 메모리를 직접 읽을 수 없다.
2. **스레드**: 프로세스 내부의 실행 흐름이다. 스레드마다 스택, 레지스터, 프로그램 카운터, TLS는 따로 두고, 코드 세그먼트·힙·전역 데이터·파일 디스크립터는 공유한다.
3. **생성 비용**: `fork()`는 페이지 테이블과 자원을 복제하므로 비싸고, `pthread_create()`는 공유 주소 공간 안에 스택과 TCB만 만들면 된다.
4. **전환 비용**: 프로세스 전환은 페이지 테이블 교체(TLB flush)를 동반하지만, 같은 프로세스의 스레드 전환은 주소 공간이 같아 더 가볍다.
5. **격리**: 프로세스는 커널이 주소 공간을 분리해 주므로 서로 침범할 수 없다. 스레드는 같은 힙을 공유하므로 락·원자 연산으로 동기화해야 한다.
6. **통신**: 프로세스 간에는 파이프, 소켓, 공유 메모리, 시그널 같은 IPC가 필요하다. 스레드 간에는 공유 변수와 동기화 기본요소를 쓴다.

### 4. 비교와 트레이드오프

| 구분 | 프로세스 | 스레드 |
| :--- | :--- | :--- |
| 주소 공간 | 독립 | 공유 |
| 생성 비용 | 큼 (fork/exec) | 작음 (pthread_create) |
| 전환 비용 | 큼 (페이지 테이블 교체) | 작음 |
| 장애 격리 | 강함 | 약함 (한 스레드 크래시 = 프로세스 종료) |
| 통신 | IPC 필요 | 공유 메모리 직접 접근 |
| 동기화 | 상대적으로 단순 | 락·조건변수 필수 |

### 5. 코드 예시

```c
#include <pthread.h>
#include <stdio.h>

static int shared = 0;

void* worker(void* arg) {
  shared += 1; // 경쟁 조건: 실제로는 락/원자 연산 필요
  printf("thread %ld: %d\n", (long)arg, shared);
  return NULL;
}

int main(void) {
  pthread_t t1, t2;
  pthread_create(&t1, NULL, worker, (void*)1);
  pthread_create(&t2, NULL, worker, (void*)2);
  pthread_join(t1, NULL);
  pthread_join(t2, NULL);
  return 0;
}
```

프로세스로 분리하면 `fork()` 후 각자 복사본을 갖고, 공유하려면 `shm_open` 같은 공유 메모리와 동기화가 필요하다.

### 6. 흔한 오개념

- **오개념**: 스레드는 프로세스보다 항상 빠르다.
  - **실제**: 생성·전환·통신 비용은 작지만, 락 경합과 캐시 일관성 비용이 커질 수 있다. CPU-bound 작업을 코어별로 완전히 격리하려면 프로세스가 유리할 때도 있다.
- **오개념**: 한 스레드가 예외로 죽어도 다른 스레드는 계속 실행된다.
  - **실제**: 같은 프로세스의 스레드는 주소 공간과 자원을 공유하므로, 처리되지 않은 치명적 오류는 보통 프로세스 전체를 종료시킨다.
- **오개념**: 스레드는 힙과 전역 변수를 공유하지 않는다.
  - **실제**: 코드, 데이터, 힙, 파일 디스크립터를 공유한다. 스레드별로 분리되는 것은 스택, 레지스터, PC, TLS다.

### 7. 엣지 케이스

- `fork()` 직후 자식은 부모의 메모리를 COW(Copy-On-Write)로 공유하다가 쓰기 시 복사한다.
- 스레드 취소는 비동기 취소 지점과 정리 핸들러 때문에 예측이 어렵다.
- 컨테이너는 호스트 커널을 공유하므로 프로세스 격리는 네임스페이스·cgroup 조합으로 구현된다.

### 8. 인출 체크포인트

- [ ] 프로세스와 스레드가 공유하는 자원과 분리하는 자원을 구분했는가
- [ ] 생성·전환 비용 차이의 원인을 주소 공간과 페이지 테이블로 설명했는가
- [ ] 장애 격리와 동기화 필요성의 트레이드오프를 설명했는가

### 9. 원문 근거

- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md
- `trimstray/the-book-of-secret-knowledge/README.md` — https://github.com/trimstray/the-book-of-secret-knowledge/blob/HEAD/README.md

---

## 各层作用及协议

- **ID**: `os.topic-13hz` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Bit, RJ45

### 1. 한 줄 핵심 정의

分层 | 作用 | 协议 |---|--- 物理层 | 通过媒介传输比特，确定机械及电气规范（比特 Bit） | RJ45、CLOCK、IEEE802.3（中继器，集线器） 数据链路层|将比特组装成帧和点到点的传递（帧 Frame）| PPP、FR、HDLC、VLAN、MAC（网桥，交换机） 网络层|负责数据包从源到宿的传递和网际互连（包 Packet）|IP、ICMP、ARP、RARP、OSPF、IPX、RIP、IGRP（路由器） 运输层|提供端到端的可靠报文传递和错误恢复（ 段Segment）|TCP、UDP、SPX 会话层|建立、管理和终止会话（会话协议数据单元 SPDU）|NFS、SQL、NETBIOS、RPC 表示层|对数据进行翻译、加密和压缩（表示协议数据单元 PPDU）|JPEG、MPEG、ASCII 应用层|允许访问OSI环境的手段（应用协议数据单元 APDU）|FTP、DNS、Telnet、SMTP、HTTP…

### 2. 왜 필요한가

‘各层作用及协议’은(는) huihut/interview의 `docs/README.md` 원문 “☁️ 计算机网络 > 各层作用及协议”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

分层 | 作用 | 协议
---|---|---
物理层 | 通过媒介传输比特，确定机械及电气规范（比特 Bit） | RJ45、CLOCK、IEEE802.3（中继器，集线器）
数据链路层|将比特组装成帧和点到点的传递（帧 Frame）| PPP、FR、HDLC、VLAN、MAC（网桥，交换机）
网络层|负责数据包从源到宿的传递和网际互连（包 Packet）|IP、ICMP、ARP、RARP、OSPF、IPX、RIP、IGRP（路由器）
运输层|提供端到端的可靠报文传递和错误恢复（ 段Segment）|TCP、UDP、SPX
会话层|建立、管理和终止会话（会话协议数据单元 SPDU）|NFS、SQL、NETBIOS、RPC
表示层|对数据进行翻译、加密和压缩（表示协议数据单元 PPDU）|JPEG、MPEG、ASCII
应用层|允许访问OSI环境的手段（应用协议数据单元 APDU）|FTP、DNS、Telnet、SMTP、HTTP、WWW、NFS

### 8. 인출 체크포인트

- [ ] ‘各层作用及协议’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘各层作用及协议’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘各层作用及协议’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L2102` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L2109` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## 基本概念

- **ID**: `os.topic-1509` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: DataBase, DataBase Management System

### 1. 한 줄 핵심 정의

数据（data）：描述事物的符号记录称为数据。 数据库（DataBase，DB）：是长期存储在计算机内、有组织的、可共享的大量数据的集合，具有永久存储、有组织、可共享三个基本特点。 数据库管理系统（DataBase Management System，DBMS）：是位于用户与操作系统之间的一层数据管理软件。 数据库系统（DataBase System，DBS）：是由数据库、数据库管理系统（及其应用开发工具）、应用程序和数据库管理员（DataBase Administrator DBA）组成的存储、管理、处理和维护数据的系统。 实体（entity）：客观存在并可相互区别的事物称为实体。 属性（attribute）：实体所具有的某一特性称为属性。 码（key）：唯一标识实体的属性集称为码。 实体型（entity type）：用实体名及其属性名集合来抽象和刻画同类实体，称为实体型。 实体集（entity set）：同一实体型的集合称…

### 2. 왜 필요한가

‘基本概念’은(는) huihut/interview의 `docs/README.md` 원문 “💾 数据库 > 基本概念”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

* 数据（data）：描述事物的符号记录称为数据。
* 数据库（DataBase，DB）：是长期存储在计算机内、有组织的、可共享的大量数据的集合，具有永久存储、有组织、可共享三个基本特点。
* 数据库管理系统（DataBase Management System，DBMS）：是位于用户与操作系统之间的一层数据管理软件。
* 数据库系统（DataBase System，DBS）：是由数据库、数据库管理系统（及其应用开发工具）、应用程序和数据库管理员（DataBase Administrator DBA）组成的存储、管理、处理和维护数据的系统。
* 实体（entity）：客观存在并可相互区别的事物称为实体。
* 属性（attribute）：实体所具有的某一特性称为属性。
* 码（key）：唯一标识实体的属性集称为码。
* 实体型（entity type）：用实体名及其属性名集合来抽象和刻画同类实体，称为实体型。
* 实体集（entity set）：同一实体型的集合称为实体集。
* 联系（relationship）：实体之间的联系通常是指不同实体集之间的联系。
* 模式（schema）：模式也称逻辑模式，是数据库全体数据的逻辑结构和特征的描述，是所有用户的公共数据视图。
* 外模式（external schema）：外模式也称子模式（subschema）或用户模式，它是数据库用户（包括应用程序员和最终用户）能够看见和使用的局部数据的逻辑结构和特征的描述，是数据库用户的数据视图，是与某一应用有关的数据的逻辑表示。
* 内模式（internal schema）：内模式也称为存储模式（storage schema），一个数据库只有一个内模式。他是数据物理结构和存储方式的描述，是数据库在数据库内部的组织方式。

### 8. 인출 체크포인트

- [ ] ‘基本概念’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘基本概念’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘基本概念’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L2565` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L2572` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## 其他算法

- **ID**: `os.topic-yi21` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Problems, RoundRobinProblem

### 1. 한 줄 핵심 정의

算法 |思想| 应用 |---|--- 分治法|把一个复杂的问题分成两个或更多的相同或相似的子问题，直到最后子问题可以简单的直接求解，原问题的解即子问题的解的合并|循环赛日程安排问题、排序算法（快速排序、归并排序） 动态规划|通过把原问题分解为相对简单的子问题的方式求解复杂问题的方法，适用于有重叠子问题和最优子结构性质的问题|背包问题、斐波那契数列 贪心法|一种在每一步选择中都采取在当前状态下最好或最优（即最有利）的选择，从而希望导致结果是最好或最优的算法|旅行推销员问题（最短路径问题）、最小生成树、哈夫曼编码

### 2. 왜 필요한가

‘其他算法’은(는) huihut/interview의 `docs/README.md` 원문 “⚡️ 算法 > 其他算法”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

算法 |思想| 应用
---|---|---
[分治法](https://zh.wikipedia.org/wiki/%E5%88%86%E6%B2%BB%E6%B3%95)|把一个复杂的问题分成两个或更多的相同或相似的子问题，直到最后子问题可以简单的直接求解，原问题的解即子问题的解的合并|[循环赛日程安排问题](https://github.com/huihut/interview/tree/master/Problems/RoundRobinProblem)、排序算法（快速排序、归并排序）
[动态规划](https://zh.wikipedia.org/wiki/%E5%8A%A8%E6%80%81%E8%A7%84%E5%88%92)|通过把原问题分解为相对简单的子问题的方式求解复杂问题的方法，适用于有重叠子问题和最优子结构性质的问题|[背包问题](https://github.com/huihut/interview/tree/master/Problems/KnapsackProblem)、斐波那契数列
[贪心法](https://zh.wikipedia.org/wiki/%E8%B4%AA%E5%BF%83%E6%B3%95)|一种在每一步选择中都采取在当前状态下最好或最优（即最有利）的选择，从而希望导致结果是最好或最优的算法|旅行推销员问题（最短路径问题）、最小生成树、哈夫曼编码

<a id="problems"></a>

### 8. 인출 체크포인트

- [ ] ‘其他算法’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘其他算法’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘其他算法’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L1819` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L1826` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## 常用 SQL 操作

- **ID**: `os.sql-b8hi` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: SQL, CREATE SCHEMA

### 1. 한 줄 핵심 정의

对象类型 对象 操作类型 数据库模式 模式 CREATE SCHEMA 基本表 CREATE TABLE ， ALTER TABLE 视图 CREATE VIEW 索引 CREATE INDEX 数据 基本表和视图 SELECT ， INSERT ， UPDATE ， DELETE ， REFERENCES ， ALL PRIVILEGES 属性列 SELECT ， INSERT ， UPDATE ， REFERENCES ， ALL PRIVILEGES

### 2. 왜 필요한가

‘常用 SQL 操作’은(는) huihut/interview의 `docs/README.md` 원문 “💾 数据库 > 常用 SQL 操作”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

<table>
  <tr>
    <th>对象类型</th>
    <th>对象</th>
    <th>操作类型</th>
  </tr>
  <tr>
    <td rowspan="4">数据库模式</td>
    <td>模式</td>
    <td><code>CREATE SCHEMA</code></td>
  </tr>
  <tr>
    <td>基本表</td>
    <td><code>CREATE TABLE</code>，<code>ALTER TABLE</code></td>
  </tr>
    <tr>
    <td>视图</td>
    <td><code>CREATE VIEW</code></td>
  </tr>
    <tr>
    <td>索引</td>
    <td><code>CREATE INDEX</code></td>
  </tr>
    <tr>
    <td rowspan="2">数据</td>
    <td>基本表和视图</td>
    <td><code>SELECT</code>，<code>INSERT</code>，<code>UPDATE</code>，<code>DELETE</code>，<code>REFERENCES</code>，<code>ALL PRIVILEGES</code></td>
  </tr>
    <tr>
    <td>属性列</td>
    <td><code>SELECT</code>，<code>INSERT</code>，<code>UPDATE</code>，<code>REFERENCES</code>，<code>ALL PRIVILEGES</code></td>
  </tr>
</table>

> SQL 语法教程：[runoob . SQL 教程](http://www.runoob.com/sql/sql-tutorial.html)

### 8. 인출 체크포인트

- [ ] ‘常用 SQL 操作’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘常用 SQL 操作’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘常用 SQL 操作’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L2597` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L2604` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## 常用数据模型

- **ID**: `os.topic-ig13` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported

### 1. 한 줄 핵심 정의

层次模型（hierarchical model） 网状模型（network model） 关系模型（relational model） 关系（relation）：一个关系对应通常说的一张表 元组（tuple）：表中的一行即为一个元组 属性（attribute）：表中的一列即为一个属性 码（key）：表中可以唯一确定一个元组的某个属性组 域（domain）：一组具有相同数据类型的值的集合 分量：元组中的一个属性值 关系模式：对关系的描述，一般表示为 关系名(属性1, 属性2, ..., 属性n) 面向对象数据模型（object oriented data model） 对象关系数据模型（object relational data model） 半结构化数据模型（semistructure data model）

### 2. 왜 필요한가

‘常用数据模型’은(는) huihut/interview의 `docs/README.md` 원문 “💾 数据库 > 常用数据模型”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

* 层次模型（hierarchical model）
* 网状模型（network model）
* 关系模型（relational model）
    * 关系（relation）：一个关系对应通常说的一张表
    * 元组（tuple）：表中的一行即为一个元组
    * 属性（attribute）：表中的一列即为一个属性
    * 码（key）：表中可以唯一确定一个元组的某个属性组
    * 域（domain）：一组具有相同数据类型的值的集合
    * 分量：元组中的一个属性值
    * 关系模式：对关系的描述，一般表示为 `关系名(属性1, 属性2, ..., 属性n)`
* 面向对象数据模型（object oriented data model）
* 对象关系数据模型（object relational data model）
* 半结构化数据模型（semistructure data model）

### 8. 인출 체크포인트

- [ ] ‘常用数据模型’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘常用数据模型’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘常用数据模型’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L2581` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L2588` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## 容器（containers） — map

- **ID**: `os.containers-map-djys` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported

### 1. 한 줄 핵심 정의

map 是关联容器，按照特定顺序存储由 key value (键值) 和 mapped value (映射值) 组合形成的元素。

### 2. 왜 필요한가

‘容器（containers） — map’은(는) huihut/interview의 `STL/README.md` 원문 “容器（containers） > map”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

map 是关联容器，按照特定顺序存储由 key value (键值) 和 mapped value (映射值) 组合形成的元素。

方法|含义
---|---
map|构造函数
begin|返回引用容器中第一个元素的迭代器
key_comp|返回容器用于比较键的比较对象的副本
value_comp|返回可用于比较两个元素的比较对象，以获取第一个元素的键是否在第二个元素之前
find|在容器中搜索具有等于 k（参数）的键的元素，如果找到则返回一个迭代器，否则返回 map::end 的迭代器
count|在容器中搜索具有等于 k（参数）的键的元素，并返回匹配的数量
lower_bound|返回一个非递减序列 `[first, last)`（参数）中的第一个大于等于值 val（参数）的位置的迭代器
upper_bound|返回一个非递减序列 `[first, last)`（参数）中第一个大于 val（参数）的位置的迭代器
equal_range|获取相同元素的范围，返回包含容器中所有具有与 k（参数）等价的键的元素的范围边界（`pair< map<char,int>::iterator, map<char,int>::iterator >`）

### 8. 인출 체크포인트

- [ ] ‘容器（containers） — map’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘容器（containers） — map’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘容器（containers） — map’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/STL/README.md#L117` — https://github.com/huihut/interview/blob/HEAD/STL/README.md

---

## 后台/服务器

- **ID**: `os.topic-kvsx` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: JAVA, TCP

### 1. 한 줄 핵심 정의

编程基本功扎实，掌握 C/C++/JAVA 等开发语言、常用算法和数据结构； 熟悉 TCP/UDP 网络协议及相关编程、进程间通讯编程； 了解 Python、Shell、Perl 等脚本语言； 了解 MYSQL 及 SQL 语言、编程，了解 NoSQL, key-value 存储原理； 全面、扎实的软件知识结构，掌握操作系统、软件工程、设计模式、数据结构、数据库系统、网络安全等专业知识； 了解分布式系统设计与开发、负载均衡技术，系统容灾设计，高可用系统等知识。

### 2. 왜 필요한가

‘后台/服务器’은(는) huihut/interview의 `docs/README.md` 원문 “🔱 C/C++ 发展方向 > 后台/服务器”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

【后台开发】

* 编程基本功扎实，掌握 C/C++/JAVA 等开发语言、常用算法和数据结构；
* 熟悉 TCP/UDP 网络协议及相关编程、进程间通讯编程；
* 了解 Python、Shell、Perl 等脚本语言；
* 了解 MYSQL 及 SQL 语言、编程，了解 NoSQL, key-value 存储原理；
* 全面、扎实的软件知识结构，掌握操作系统、软件工程、设计模式、数据结构、数据库系统、网络安全等专业知识；
* 了解分布式系统设计与开发、负载均衡技术，系统容灾设计，高可用系统等知识。

### 8. 인출 체크포인트

- [ ] ‘后台/服务器’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘后台/服务器’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘后台/服务器’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L3318` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L3325` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## 内存、栈、堆

- **ID**: `os.topic-1qo9` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: NULL

### 1. 한 줄 핵심 정의

栈：由操作系统自动分配释放，存放函数的参数值、局部变量等的值，用于维护函数调用的上下文 堆：一般由程序员分配释放，若程序员不释放，程序结束时可能由操作系统回收，用来容纳应用程序动态分配的内存区域 可执行文件映像：存储着可执行文件在内存中的映像，由装载器装载时将可执行文件的内存读取或映射到这里 保留区：保留区并不是一个单一的内存区域，而是对内存中受到保护而禁止访问的内存区域的总称，如通常 C 语言讲无效指针赋值为 0（NULL），因此 0 地址正常情况下不可能有效的访问数据

### 2. 왜 필요한가

‘内存、栈、堆’은(는) huihut/interview의 `docs/README.md` 원문 “⚙️ 链接装载库 > 内存、栈、堆”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

一般应用程序内存空间有如下区域：

* 栈：由操作系统自动分配释放，存放函数的参数值、局部变量等的值，用于维护函数调用的上下文
* 堆：一般由程序员分配释放，若程序员不释放，程序结束时可能由操作系统回收，用来容纳应用程序动态分配的内存区域
* 可执行文件映像：存储着可执行文件在内存中的映像，由装载器装载时将可执行文件的内存读取或映射到这里
* 保留区：保留区并不是一个单一的内存区域，而是对内存中受到保护而禁止访问的内存区域的总称，如通常 C 语言讲无效指针赋值为 0（NULL），因此 0 地址正常情况下不可能有效的访问数据

### 8. 인출 체크포인트

- [ ] ‘内存、栈、堆’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘内存、栈、堆’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘内存、栈、堆’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L2729` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L2736` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## 并发控制

- **ID**: `os.topic-1jlo` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported

### 1. 한 줄 핵심 정의

事务是并发控制的基本单位。 并发操作带来的数据不一致性包括：丢失修改、不可重复读、读 “脏” 数据。 并发控制主要技术：封锁、时间戳、乐观控制法、多版本并发控制等。 基本封锁类型：排他锁（X 锁 / 写锁）、共享锁（S 锁 / 读锁）。 活锁死锁： 活锁：事务永远处于等待状态，可通过先来先服务的策略避免。 死锁：事务永远不能结束 预防：一次封锁法、顺序封锁法； 诊断：超时法、等待图法； 解除：撤销处理死锁代价最小的事务，并释放此事务的所有的锁，使其他事务得以继续运行下去。 可串行化调度：多个事务的并发执行是正确的，当且仅当其结果与按某一次序串行地执行这些事务时的结果相同。可串行性是并发事务正确调度的准则。

### 2. 왜 필요한가

‘并发控制’은(는) huihut/interview의 `docs/README.md` 원문 “💾 数据库 > 并发控制”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

* 事务是并发控制的基本单位。
* 并发操作带来的数据不一致性包括：丢失修改、不可重复读、读 “脏” 数据。
* 并发控制主要技术：封锁、时间戳、乐观控制法、多版本并发控制等。
* 基本封锁类型：排他锁（X 锁 / 写锁）、共享锁（S 锁 / 读锁）。
* 活锁死锁：
    * 活锁：事务永远处于等待状态，可通过先来先服务的策略避免。
    * 死锁：事务永远不能结束
        * 预防：一次封锁法、顺序封锁法；
        * 诊断：超时法、等待图法；
        * 解除：撤销处理死锁代价最小的事务，并释放此事务的所有的锁，使其他事务得以继续运行下去。
* 可串行化调度：多个事务的并发执行是正确的，当且仅当其结果与按某一次序串行地执行这些事务时的结果相同。可串行性是并发事务正确调度的准则。

<a id="design-pattern"></a>

### 8. 인출 체크포인트

- [ ] ‘并发控制’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘并发控制’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘并发控制’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L2672` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L2679` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## 桌面客户端

- **ID**: `os.topic-12gj` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: MFC, STL

### 1. 한 줄 핵심 정의

计算机软件相关专业本科或以上学历，热爱编程，基础扎实，理解算法和数据结构相关知识； 熟悉 windows 操作系统的内存管理、文件系统、进程线程调度； 熟悉 MFC/windows 界面实现机制，熟练使用 VC，精通 C/C++，熟练使用 STL，以及 Windows 下网络编程经验； 熟练掌握 Windows 客户端开发、调试，有 Windows 应用软件开发经验优先； 对于创新及解决具有挑战性的问题充满激情，具有良好的算法基础及系统分析能力。

### 2. 왜 필요한가

‘桌面客户端’은(는) huihut/interview의 `docs/README.md` 원문 “🔱 C/C++ 发展方向 > 桌面客户端”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

【PC 客户端开发】

* 计算机软件相关专业本科或以上学历，热爱编程，基础扎实，理解算法和数据结构相关知识；  
* 熟悉 windows 操作系统的内存管理、文件系统、进程线程调度； 
* 熟悉 MFC/windows 界面实现机制，熟练使用 VC，精通 C/C++，熟练使用 STL，以及 Windows 下网络编程经验；
* 熟练掌握 Windows 客户端开发、调试，有 Windows 应用软件开发经验优先；
* 对于创新及解决具有挑战性的问题充满激情，具有良好的算法基础及系统分析能力。

### 8. 인출 체크포인트

- [ ] ‘桌面客户端’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘桌面客户端’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘桌面客户端’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L3329` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L3336` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## 虚函数、纯虚函数

- **ID**: `os.topic-h5ew` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: CSDN

### 1. 한 줄 핵심 정의

类里如果声明了虚函数，这个函数是实现的，哪怕是空实现，它的作用就是为了能让这个函数在它的子类里面可以被覆盖（override），这样的话，编译器就可以使用后期绑定来达到多态了。纯虚函数只是一个接口，是个函数的声明而已，它要留到子类里去实现。 虚函数在子类里面可以不重写；但纯虚函数必须在子类实现才可以实例化子类。 虚函数的类用于 “实作继承”，继承接口的同时也继承了父类的实现。纯虚函数关注的是接口的统一性，实现由子类完成。 带纯虚函数的类叫抽象类，这种类不能直接生成对象，而只有被继承，并重写其虚函数后，才能使用。抽象类被继承后，子类可以继续是抽象类，也可以是普通类。 虚基类是虚继承中的基类，具体见下文虚继承。

### 2. 왜 필요한가

‘虚函数、纯虚函数’은(는) huihut/interview의 `docs/README.md` 원문 “➕ C/C++ > 虚函数、纯虚函数”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

* 类里如果声明了虚函数，这个函数是实现的，哪怕是空实现，它的作用就是为了能让这个函数在它的子类里面可以被覆盖（override），这样的话，编译器就可以使用后期绑定来达到多态了。纯虚函数只是一个接口，是个函数的声明而已，它要留到子类里去实现。 
* 虚函数在子类里面可以不重写；但纯虚函数必须在子类实现才可以实例化子类。
* 虚函数的类用于 “实作继承”，继承接口的同时也继承了父类的实现。纯虚函数关注的是接口的统一性，实现由子类完成。 
* 带纯虚函数的类叫抽象类，这种类不能直接生成对象，而只有被继承，并重写其虚函数后，才能使用。抽象类被继承后，子类可以继续是抽象类，也可以是普通类。
* 虚基类是虚继承中的基类，具体见下文虚继承。

> [CSDN . C++ 中的虚函数、纯虚函数区别和联系](https://blog.csdn.net/u012260238/article/details/53610462)

### 8. 인출 체크포인트

- [ ] ‘虚函数、纯虚函数’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘虚函数、纯虚函数’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘虚函数、纯虚函数’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L917` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L924` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## C++11 编译 — 物理层

- **ID**: `os.c-11-a9zp` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: C++11, FDM

### 1. 한 줄 핵심 정의

传输数据的单位：比特 数据传输系统：源系统（源点、发送器） --> 传输系统 --> 目的系统（接收器、终点）

### 2. 왜 필요한가

‘C++11 编译 — 物理层’은(는) huihut/interview의 `docs/README.md` 원문 “☁️ 计算机网络 > 物理层”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

* 传输数据的单位：比特
* 数据传输系统：源系统（源点、发送器） --> 传输系统 --> 目的系统（接收器、终点）

通道：
* 单向通道（单工通道）：只有一个方向通信，没有反方向交互，如广播
* 双向交替通信（半双工通信）：通信双方都可发消息，但不能同时发送或接收
* 双向同时通信（全双工通信）：通信双方可以同时发送和接收信息

通道复用技术：
* 频分复用（FDM，Frequency Division Multiplexing）：不同用户在不同频带，所用用户在同样时间占用不同带宽资源
* 时分复用（TDM，Time Division Multiplexing）：不同用户在同一时间段的不同时间片，所有用户在不同时间占用同样的频带宽度
* 波分复用（WDM，Wavelength Division Multiplexing）：光的频分复用
* 码分复用（CDM，Code Division Multiplexing）：不同用户使用不同的码，可以在同样时间使用同样频带通信

### 8. 인출 체크포인트

- [ ] ‘C++11 编译 — 物理层’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘C++11 编译 — 物理层’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘C++11 编译 — 物理层’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L2115` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L2122` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## C++11 编译 — 虚继承

- **ID**: `os.c-11-1b5q` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: C++11

### 1. 한 줄 핵심 정의

虚继承用于解决多继承条件下的菱形继承问题（浪费存储空间、存在二义性）。

### 2. 왜 필요한가

‘C++11 编译 — 虚继承’은(는) huihut/interview의 `docs/README.md` 원문 “➕ C/C++ > 虚继承”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

虚继承用于解决多继承条件下的菱形继承问题（浪费存储空间、存在二义性）。

底层实现原理与编译器相关，一般通过**虚基类指针**和**虚基类表**实现，每个虚继承的子类都有一个虚基类指针（占用一个指针的存储空间，4字节）和虚基类表（不占用类对象的存储空间）（需要强调的是，虚基类依旧会在子类里面存在拷贝，只是仅仅最多存在一份而已，并不是不在子类里面了）；当虚继承的子类被当做父类继承时，虚基类指针也会被继承。

实际上，vbptr 指的是虚基类表指针（virtual base table pointer），该指针指向了一个虚基类表（virtual table），虚表中记录了虚基类与本类的偏移地址；通过偏移地址，这样就找到了虚基类成员，而虚继承也不用像普通多继承那样维持着公共基类（虚基类）的两份同样的拷贝，节省了存储空间。

### 8. 인출 체크포인트

- [ ] ‘C++11 编译 — 虚继承’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘C++11 编译 — 虚继承’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘C++11 编译 — 虚继承’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L934` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L941` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## forward\list

- **ID**: `os.forward-list-1reo` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Modifiers, Modifiersclass

### 1. 한 줄 핵심 정의

forwardlist（单向链表）是序列容器，允许在序列中的任何地方进行恒定的时间插入和擦除操作。

### 2. 왜 필요한가

‘forward\list’은(는) huihut/interview의 `STL/STL.md` 원문 “STL > 容器（containers） > forward\list”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

forward_list（单向链表）是序列容器，允许在序列中的任何地方进行恒定的时间插入和擦除操作。

forward\_list（单向链表）被实现为单链表; 单链表可以将它们包含的每个元素存储在不同和不相关的存储位置中。通过关联到序列中下一个元素的链接的每个元素来保留排序。forward\_list容器和列表

之间的主要设计区别容器是第一个内部只保留一个到下一个元素的链接，而后者每个元素保留两个链接：一个指向下一个元素，一个指向前一个元素，允许在两个方向上有效的迭代，但是每个元素消耗额外的存储空间并且插入和移除元件的时间开销略高。因此，forward_list对象比列表对象更有效率，尽管它们只能向前迭代。

与其他基本的标准序列容器（array，vector和deque），forward_list通常在插入，提取和移动容器内任何位置的元素方面效果更好，因此也适用于密集使用这些元素的算法，如排序算法。

的主要缺点修饰符Modifiers S和列表相比这些其它序列容器s是说，他们缺乏可以通过位置的元素的直接访问; 例如，要访问forward_list中的第六个元素，必须从开始位置迭代到该位置，这需要在这些位置之间的线性时间。它们还消耗一些额外的内存来保持与每个元素相关联的链接信息（这可能是大型小元素列表的重要因素）。

该修饰符Modifiersclass模板的设计考虑到效率：按照设计，它与简单的手写C型单链表一样高效，实际上是唯一的标准容器，为了效率的考虑故意缺少尺寸成员函数：由于其性质作为一个链表，具有一个需要一定时间的大小的成员将需要它保持一个内部计数器的大小（如列表所示）。这会消耗一些额外的存储空间，并使插入和删除操作效率稍低。要获取forward_list对象的大小，可以使用距离算法的开始和结束，这是一个需要线性时间的操作。

### 8. 인출 체크포인트

- [ ] ‘forward\list’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘forward\list’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘forward\list’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/STL/STL.md#L1902` — https://github.com/huihut/interview/blob/HEAD/STL/STL.md

---

## Game suggestion app — 설계 요구사항

- **ID**: `os.game-suggestion-app-설계-요구사항-1qo2` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Game, Game

### 1. 한 줄 핵심 정의

An app where users can create polls where voters can suggest any games available on IGDB to play on a stream or a gaming get-together. IGDB (Internet Game Data Base) has a handy API for getting games and implementing some kind of AJAX search for it would be necessary.

### 2. 왜 필요한가

‘Game suggestion app — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/Game-Suggestion-App.md` 원문 “Game suggestion app”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Game suggestion app

**Tier:** 2-Intermediate

An app where users can create polls where voters can suggest any games available on [IGDB](https://www.igdb.com/) to play on a stream or a gaming get-together. IGDB (Internet Game Data Base) has a handy [API](https://www.igdb.com/api) for getting games and implementing some kind of AJAX search for it would be necessary.

## User Stories

-   [ ] User can create polls
-   [ ] User can vote on polls (add games)
-   [ ] User can see the poll results as a top 10 or 5 list of the most voted games

## Bonus features

-   [ ] Poll admin can restrict the voting to a certain tag or genre
-   [ ] User can login and see their old polls

## Useful links and resources

-   [IGDB API documentation](https://api-docs.igdb.com/)

## Example projects

-   [Strawpoll, one of the most popular polling apps](https://www.strawpoll.me/)

### 8. 인출 체크포인트

- [ ] ‘Game suggestion app — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Game suggestion app — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Game suggestion app — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/Game-Suggestion-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/Game-Suggestion-App.md

---

## Image Scanner — 설계 요구사항

- **ID**: `os.image-scanner-설계-요구사항-1squ` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Image Scanner, Image Scanner

### 1. 한 줄 핵심 정의

Create an android and ios app to find phone numbers, email and website links available in a photo and then organise it in the app.

### 2. 왜 필요한가

‘Image Scanner — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/Image-Scaner.md` 원문 “Image Scanner”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Image Scanner

**Tier:** 2-Intermediate

Create an android and ios app to find phone numbers, email and website links available in a photo and then organise it in the app.

## User Stories

-   [ ] User can either click a photo or upload a photo from the gallery
-   [ ] Processing is done on the image.
-   [ ] If there are any phone numbers, email or web links present in the image then they are listed in the cards properly organized.
-   [ ] On tap on the details, an option is provided to save as contact.
-   [ ] History of search results are provided in the list view

## Bonus features

-   [ ] Provide an option to add tags for each search results.
-   [ ] Add search funtionality based on tags
-   [ ] Add login and sync the results across multiple devices.

## Useful links and resources

-   Use google OCR to read text from the image uploaded. https://cloud.google.com/vision/docs/ocr
-   Apply regex to identify the phone number , emails and website links on the text identified from the OCR. 

## Example projects

- Android App for text detection - https://github.com/alexzaitsev/ocr-google-vision

### 8. 인출 체크포인트

- [ ] ‘Image Scanner — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Image Scanner — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Image Scanner — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/Image-Scaner.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/Image-Scaner.md

---

## Name generation using Recurrent Neural Networks — 설계 요구사항

- **ID**: `os.name-generation-using-recurrent-neural-networks-설계-요구사항-1598` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Name, Recurrent Neural Networks

### 1. 한 줄 핵심 정의

Name generation using Recurrent Neural Networks

### 2. 왜 필요한가

‘Name generation using Recurrent Neural Networks — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/Name-Generator.md` 원문 “Name generation using Recurrent Neural Networks”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Name generation using Recurrent Neural Networks

**Tier:** 2-Intermediate

Name Generation is nothing more than a sequence of letters that follow certain patterns to create a certain probability density for choosing the next letter in a name.
This App should utilize a RNN model with LSTM/GRUs to ensure highly likeable naming patterns

## User Stories

-   [ ] User can specify the first 2 to 3 letters to be used for the initial name
-   [ ] Use can see the generated name and use it accordingly


## Useful links and resources

-	[RNN for Pokemon names](https://towardsdatascience.com/generating-pok%C3%A9mon-names-using-rnns-f41003143333)
-	[RNN for Dinosaur names](https://datascience-enthusiast.com/DL/Dinosaurus_Island_Character_level_language_model.html)

### 8. 인출 체크포인트

- [ ] ‘Name generation using Recurrent Neural Networks — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Name generation using Recurrent Neural Networks — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Name generation using Recurrent Neural Networks — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/Name-Generator.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/Name-Generator.md

---

## Random-Number-Generator — 설계 요구사항

- **ID**: `os.random-number-generator-설계-요구사항-1hpt` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Random-Number-Generator, Random-Number-Generator

### 1. 한 줄 핵심 정의

Generate a random number between a range of defined minimun and maximun.

### 2. 왜 필요한가

‘Random-Number-Generator — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/Random-Number-Generator.md` 원문 “Random-Number-Generator”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Random-Number-Generator

**Tier:** 1-Beginner

Generate a random number between a range of defined minimun and maximun.

The generator allows the user to use the random property for purposes like games that contains some kind of lottary or for statistics.

## User Stories

-   [ ] User can define maximun and minimun values for the random number.
-   [ ] User can press the generate button to generate random number.

## Bonus features

-   [ ] User can add option for negative values
-   [ ] User can add option for decimal numbers

## Useful links and resources

[What's this fuss about true randomness?](https://www.random.org/)

## Example projects

Try not to view this until you've developed your own solution:

-   [Example](https://alonjoshua.github.io/random-number-generator/)
-   [Project](https://github.com/AlonJoshua/random-number-generator/)

### 8. 인출 체크포인트

- [ ] ‘Random-Number-Generator — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Random-Number-Generator — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Random-Number-Generator — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/Random-Number-Generator.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/Random-Number-Generator.md

---

## STL 算法

- **ID**: `os.stl-fkbw` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: STL, L4808

### 1. 한 줄 핵심 정의

算法 | 底层算法 | 时间复杂度 | 可不可重复 |---|---|--- find|顺序查找|O(n)|可重复 sort|内省排序|O(nlog 2 n)|可重复 foreach|顺序遍历|O(n)|可重复 count|顺序计数|O(n)|可重复 binarysearch|二分查找|O(log 2 n)|可重复 lowerbound / upperbound|二分查找|O(log 2 n)|可重复 reverse|顺序翻转|O(n)|可重复 minelement / maxelement|顺序查找|O(n)|可重复 nthelement|快速选择|平均 O(n)|可重复 accumulate|顺序求和|O(n)|可重复

### 2. 왜 필요한가

‘STL 算法’은(는) huihut/interview의 `docs/README.md` 원문 “📦 STL > STL 算法”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

算法 | 底层算法 | 时间复杂度 | 可不可重复
---|---|---|---
[find](http://www.cplusplus.com/reference/algorithm/find/)|顺序查找|O(n)|可重复
[sort](https://github.com/gcc-mirror/gcc/blob/master/libstdc++-v3/include/bits/stl_algo.h#L4808)|[内省排序](https://en.wikipedia.org/wiki/Introsort)|O(n*log<sub>2</sub>n)|可重复
[for_each](http://www.cplusplus.com/reference/algorithm/for_each/)|顺序遍历|O(n)|可重复
[count](http://www.cplusplus.com/reference/algorithm/count/)|顺序计数|O(n)|可重复
[binary_search](http://www.cplusplus.com/reference/algorithm/binary_search/)|二分查找|O(log<sub>2</sub>n)|可重复
[lower_bound](http://www.cplusplus.com/reference/algorithm/lower_bound/) / [upper_bound](http://www.cplusplus.com/reference/algorithm/upper_bound/)|二分查找|O(log<sub>2</sub>n)|可重复
[reverse](http://www.cplusplus.com/reference/algorithm/reverse/)|顺序翻转|O(n)|可重复
[min_element](http://www.cplusplus.com/reference/algorithm/min_element/) / [max_element](http://www.cplusplus.com/reference/algorithm/max_element/)|顺序查找|O(n)|可重复
[nth_element](http://www.cplusplus.com/reference/algorithm/nth_element/)|快速选择|平均 O(n)|可重复
[accumulate](http://www.cplusplus.com/reference/numeric/accumulate/)|顺序求和|O(n)|可重复


<a id="data-structure"></a>

### 8. 인출 체크포인트

- [ ] ‘STL 算法’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘STL 算法’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘STL 算法’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L1364` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L1371` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## this 指针

- **ID**: `os.this-8dym` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: ClassName, ClassName

### 1. 한 줄 핵심 정의

1. this 指针是一个隐含于每一个非静态成员函数中的特殊指针。它指向调用该成员函数的那个对象。 2. 当对一个对象调用成员函数时，编译程序先将对象的地址赋给 this 指针，然后调用成员函数，每次成员函数存取数据成员时，都隐式使用 this 指针。 3. 当一个成员函数被调用时，自动向它传递一个隐含的参数，该参数是一个指向这个成员函数所在的对象的指针。 4. this 指针被隐含地声明为: ClassName const this，这意味着不能给 this 指针赋值；在 ClassName 类的 const 成员函数中，this 指针的类型为：const ClassName const，这说明不能对 this 指针所指向的这种对象是不可修改的（即不能对这种对象的数据成员进行赋值操作）； 5. this 并不是一个常规变量，而是个右值，所以不能取得 this 的地址（不能 &this）。 6. 在以下场景中，经常需要显式引用…

### 2. 왜 필요한가

‘this 指针’은(는) huihut/interview의 `docs/README.md` 원문 “➕ C/C++ > this 指针”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

1. `this` 指针是一个隐含于每一个非静态成员函数中的特殊指针。它指向调用该成员函数的那个对象。
2. 当对一个对象调用成员函数时，编译程序先将对象的地址赋给 `this` 指针，然后调用成员函数，每次成员函数存取数据成员时，都隐式使用 `this` 指针。
3. 当一个成员函数被调用时，自动向它传递一个隐含的参数，该参数是一个指向这个成员函数所在的对象的指针。
4. `this` 指针被隐含地声明为: `ClassName *const this`，这意味着不能给 `this` 指针赋值；在 `ClassName` 类的 `const` 成员函数中，`this` 指针的类型为：`const ClassName* const`，这说明不能对 `this` 指针所指向的这种对象是不可修改的（即不能对这种对象的数据成员进行赋值操作）；
5. `this` 并不是一个常规变量，而是个右值，所以不能取得 `this` 的地址（不能 `&this`）。
6. 在以下场景中，经常需要显式引用 `this` 指针：
    1. 为实现对象的链式引用；
    2. 为避免对同一对象进行赋值操作；
    3. 在实现一些数据结构时，如 `list`。

### 8. 인출 체크포인트

- [ ] ‘this 指针’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘this 指针’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘this 指针’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L137` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L144` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## 교착 상태의 4가지 필요 조건과 해결 전략

- **ID**: `os.deadlock-conditions` · **난이도**: ★★★☆☆ · **빈출**: 5/5 · **품질**: curated
- **English**: Deadlock, Mutual Exclusion, Hold and Wait, No Preemption, Circular Wait, Banker’s Algorithm

### 1. 한 줄 핵심 정의

교착 상태는 상호 배제·점유 대기·비선점·순환 대기가 동시에 성립할 때 여러 실행 단위가 서로의 자원을 기다리며 영원히 멈추는 상태다.

### 2. 왜 필요한가

데이터베이스 트랜잭션, 락 기반 동시성 코드, 분산 락에서 교착은 실제 장애로 이어진다. 네 조건 중 하나를 깨는 예방·회피·탐지 전략을 알아야 데드락을 설계 단계에서 줄일 수 있다.

### 3. 내부 동작 메커니즘

1. **상호 배제**: 자원을 한 번에 하나만 사용할 수 있다.
2. **점유 대기**: 자원을 가진 채 다른 자원을 기다린다.
3. **비선점**: 다른 실행 단위가 자원을 강제로 빼앗을 수 없다.
4. **순환 대기**: T1 → T2 → T3 → T1처럼 대기 관계가 고리를 만든다.
5. 네 조건이 모두 성립해도 실제 교착이 반드시 발생하는 것은 아니지만, 하나라도 깨면 교착은 불가능해진다.
6. **예방**: 락 순서를 전역으로 정해 순환 대기를 깨거나, 한 번에 모든 자원을 요청해 점유 대기를 없앤다.
7. **회피**: Banker’s algorithm처럼 자원 할당 전에 안전 상태를 검사한다.
8. **탐지/복구**: 대기 그래프에서 사이클을 찾아 희생 트랜잭션을 롤백한다. DB가 흔히 이 방식을 쓴다.

### 4. 비교와 트레이드오프

| 전략 | 방법 | 비용 |
| :--- | :--- | :--- |
| 예방 | 락 순서 통일, 타임아웃 | 처리량 감소 |
| 회피 | 안전 상태 검사 | 사전 정보 필요 |
| 탐지/복구 | 대기 그래프 사이클 탐지 | 롤백 비용 |
| 무시 | 발생 시 재시도 | OOM/행 위험 |

### 5. 코드 예시

```ts
// 잘못된 예: 스레드마다 락 획득 순서가 다름
// A: lock(a) -> lock(b)
// B: lock(b) -> lock(a)
// 순환 대기 발생 가능

// 개선: 전역 순서를 정해 항상 a -> b로 획득
function transfer(from: Account, to: Account, amount: number) {
  const [first, second] = from.id < to.id ? [from, to] : [to, from];
  first.lock();
  try {
    second.lock();
    try {
      from.balance -= amount;
      to.balance += amount;
    } finally {
      second.unlock();
    }
  } finally {
    first.unlock();
  }
}
```

### 6. 흔한 오개념

- **오개념**: 교착 상태는 네 조건 중 하나만 성립해도 발생한다.
  - **실제**: 네 조건이 모두 성립해야 필요 조건이 충족된다. 다만 모두 성립해도 자원 할당 순서에 따라 실제 교착이 일어나지 않을 수 있다.
- **오개념**: 타임아웃을 걸면 교착이 예방된다.
  - **실제**: 타임아웃은 교착을 탐지하고 빠져나오는 기법에 가깝다. 이미 잡은 락을 해제하고 재시도해야 하며, 재시도가 반복되면 livelock이 될 수 있다.
- **오개념**: DB는 교착이 발생하면 항상 시스템 전체를 멈춘다.
  - **실제**: 보통 대기 그래프를 탐지해 희생 트랜잭션 하나를 롤백하고 나머지는 진행시킨다. 애플리케이션은 재시도 로직을 가져야 한다.

### 7. 엣지 케이스

- 분산 락에서는 네트워크 분할과 락 만료로 상호 배제가 깨질 수 있다. fencing token이 필요하다.
- 락 순서를 정해도 동적 자원 집합에서는 순서를 강제하기 어렵다.
- livelock은 서로 양보만 반복해 진행하지 못하는 상태로, 교착과 다르다.

### 8. 인출 체크포인트

- [ ] 교착의 네 필요 조건을 모두 설명했는가
- [ ] 예방·회피·탐지의 차이를 설명했는가
- [ ] 락 순서 통일이나 타임아웃+재시도 같은 실무 전략을 제시했는가

### 9. 원문 근거

- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md
- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md

---

## 시스템 콜과 사용자/커널 모드

- **ID**: `os.system-call-user-mode` · **난이도**: ★★★☆☆ · **빈출**: 4/5 · **품질**: curated
- **English**: System Call, User Mode, Kernel Mode, Trap, syscall, vDSO

### 1. 한 줄 핵심 정의

시스템 콜은 사용자 공간 프로그램이 파일·네트워크·메모리 같은 커널 자원에 접근하기 위해 모드를 전환하는 정해진 진입점이며, 커널이 권한과 안전성을 검사한다.

### 2. 왜 필요한가

응용 프로그램이 하드웨어를 직접 제어하면 격리와 보안이 무너진다. CPU는 권한 수준을 나누고, 위험한 작업은 커널 모드의 시스템 콜로만 허용한다. 성능 문제를 분석할 때도 syscall 빈도와 블로킹 여부가 중요하다.

### 3. 내부 동작 메커니즘

1. CPU는 ring 0(커널)과 ring 3(사용자) 같은 권한 수준을 가진다. 사용자 코드는 특권 명령을 직접 실행할 수 없다.
2. 프로그램이 `read`, `write`, `openat`, `mmap` 같은 시스템 콜을 호출하면 syscall 번호와 인자를 레지스터에 넣고 `syscall`/int 0x80 명령을 실행한다.
3. CPU가 커널 모드로 전환하고, 커널은 syscall 테이블에서 핸들러를 찾아 인자 유효성·권한을 검사한다.
4. 작업이 끝나면 결과를 레지스터에 넣고 사용자 모드로 돌아간다. 오류는 음수 errno로 반환된다.
5. 파일 읽기처럼 블로킹되는 syscall은 태스크를 sleeping 상태로 만들고 다른 태스크에 CPU를 넘긴다.
6. 모든 syscall은 모드 전환과 커널 스택 사용 비용이 있다. 잦은 작은 syscall은 `readv`/`writev`, 버퍼링, `io_uring`으로 줄일 수 있다.

### 4. 비교와 트레이드오프

| 구분 | 사용자 모드 | 커널 모드 |
| :--- | :--- | :--- |
| 권한 | 제한됨 | 특권 명령 가능 |
| 메모리 | 자기 주소 공간 | 커널 주소 공간 포함 |
| 전환 | syscall/interrupt/exception | 동일 |
| 실패 | 세그폴트 등 시그널 | 커널 패닉 가능 |

### 5. 코드 예시

```c
#include <unistd.h>
#include <errno.h>
#include <stdio.h>

int main(void) {
  char buffer[4096];
  ssize_t n = read(0, buffer, sizeof buffer); // 시스템 콜
  if (n < 0) {
    perror("read");
    return errno;
  }
  ssize_t written = write(1, buffer, (size_t)n);
  return written < 0 ? 1 : 0;
}
```

`strace -c ./program`으로 syscall별 호출 횟수와 시간을 확인할 수 있다.

### 6. 흔한 오개념

- **오개념**: 함수 호출은 모두 시스템 콜이다.
  - **실제**: 일반 라이브러리 함수는 사용자 공간에서 실행된다. `printf`는 내부 버퍼를 채우다가 필요할 때 `write` syscall을 호출한다.
- **오개념**: 시스템 콜은 하드웨어 인터럽트와 같다.
  - **실제**: 시스템 콜은 프로그램이 의도적으로 커널에 진입하는 trap이고, 인터럽트는 외부 장치나 타이머가 비동기적으로 발생시킨다.
- **오개념**: 시스템 콜 비용은 무시할 수 있을 만큼 작다.
  - **실제**: 모드 전환, 커널 스택, 검증 비용이 있어 수백 ns~수 µs가 들 수 있다. 초당 수백만 번 호출하면 큰 병목이 된다.

### 7. 엣지 케이스

- vDSO는 `gettimeofday`처럼 안전한 일부 호출을 사용자 공간에서 처리해 모드 전환을 피한다.
- seccomp는 허용할 syscall을 제한해 공격 표면을 줄인다.
- `io_uring`은 공유 링 버퍼로 syscall 진입 횟수를 줄이는 비동기 I/O 인터페이스다.

### 8. 인출 체크포인트

- [ ] 사용자/커널 모드 분리의 목적을 설명했는가
- [ ] 시스템 콜 진입과 복귀 과정을 설명했는가
- [ ] 시스템 콜 비용과 줄이는 방법을 설명했는가

### 9. 원문 근거

- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## 컨텍스트 스위치 비용

- **ID**: `os.context-switch` · **난이도**: ★★★☆☆ · **빈출**: 4/5 · **품질**: curated
- **English**: Context Switch, Scheduler, PCB, TLB, Cache Pollution

### 1. 한 줄 핵심 정의

컨텍스트 스위치는 커널이 현재 실행 문맥을 저장하고 다음 실행 문맥을 복원하는 과정이며, 직접 비용(레지스터·페이지 테이블 교체)과 간접 비용(캐시·TLB 오염)을 함께 발생시킨다.

### 2. 왜 필요한가

스레드나 프로세스를 많이 만들면 처리량이 늘 것 같지만, 스위치가 잦아지면 캐시와 TLB가 계속 비워져 실제 작업 시간이 줄어든다. 서버 튜닝과 동시성 모델 선택의 기본 지식이다.

### 3. 내부 동작 메커니즘

1. 타이머 인터럽트, 시스템 콜, 블로킹 I/O, 더 높은 우선순위 태스크 도착 등이 스케줄링을 유발한다.
2. 커널은 현재 태스크의 범용 레지스터, PC, SP, FPU 상태, 시그널 마스크 등을 커널 스택/PCB에 저장한다.
3. 스케줄러가 다음 태스크를 고르고 `switch_to`로 스택과 주소 공간을 전환한다.
4. 같은 프로세스의 스레드 전환은 주소 공간을 유지하므로 상대적으로 싸다. 다른 프로세스로 바뀌면 페이지 테이블 베이스가 바뀌고 TLB가 무효화될 수 있다.
5. 직접 비용은 수백 ns~수 µs 수준이지만, 간접 비용은 L1/L2 캐시와 TLB, 분기 예측기가 식으면서 수십 µs까지 커질 수 있다.
6. CPU 바운드 작업을 코어 수보다 훨씬 많이 만들면 스위치 오버헤드가 이득을 잠식한다.

### 4. 비교와 트레이드오프

| 구분 | 스레드 스위치 | 프로세스 스위치 |
| :--- | :--- | :--- |
| 주소 공간 | 유지 | 교체 |
| TLB | 대체로 유지 | 플러시/ASID 전환 |
| 캐시 | 일부 오염 | 더 큰 오염 |
| 비용 | 낮음 | 높음 |

### 5. 코드 예시

```bash
# 초당 컨텍스트 스위치 수 확인
vmstat 1
# cs 열이 초당 컨텍스트 스위치 수
pidstat -w 1
```

스위치가 비정상적으로 많다면 락 경합, 과도한 스레드 수, 잦은 I/O를 의심한다.

### 6. 흔한 오개념

- **오개념**: 스레드를 많이 만들수록 처리량이 선형으로 늘어난다.
  - **실제**: 코어 수를 넘어서면 스위치와 캐시 오염이 늘어 처리량이 정체하거나 감소한다. Little의 법칙과 실제 병목을 함께 봐야 한다.
- **오개념**: 컨텍스트 스위치는 사용자 공간에서 일어난다.
  - **실제**: 스케줄링과 문맥 저장/복원은 커널이 수행한다. 시스템 콜이나 인터럽트로 커널 모드에 진입한 뒤 발생한다.
- **오개념**: 컨텍스트 스위치 비용은 레지스터 저장 시간뿐이다.
  - **실제**: 캐시·TLB·분기 예측기 오염 같은 간접 비용이 더 클 수 있다. 마이크로벤치마크만 보면 과소평가하기 쉽다.

### 7. 엣지 케이스

- CPU affinity를 고정하면 캐시 재사용에는 유리하지만 부하 분산이 나빠질 수 있다.
- `voluntary_ctxt_switches`와 `nonvoluntary_ctxt_switches`를 구분하면 블로킹과 선점을 진단할 수 있다.
- 이벤트 루프 기반 서버는 스레드 수를 줄여 스위치 비용을 낮추는 대신, 긴 CPU 작업에 취약하다.

### 8. 인출 체크포인트

- [ ] 직접 비용과 간접 비용을 구분했는가
- [ ] 스레드 전환과 프로세스 전환의 차이를 주소 공간/TLB로 설명했는가
- [ ] 스레드 수와 처리량의 관계를 캐시 오염까지 포함해 설명했는가

### 9. 원문 근거

- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## 페이지 폴트와 스래싱

- **ID**: `os.page-fault-thrashing` · **난이도**: ★★★☆☆ · **빈출**: 4/5 · **품질**: curated
- **English**: Page Fault, Minor/Major Fault, Working Set, Thrashing, Swap

### 1. 한 줄 핵심 정의

페이지 폴트는 접근한 가상 페이지가 물리 메모리에 없을 때 발생하는 예외이고, 스래싱은 Working Set이 물리 메모리를 넘어 페이지 교체가 폭증하며 실제 작업보다 페이징에 시간을 쓰는 상태다.

### 2. 왜 필요한가

메모리 부족 장애는 CPU 사용률이 낮아 보이는데 응답이 느려지는 형태로 나타난다. minor/major fault와 스래싱을 구분해야 스왑, 캐시, 메모리 제한을 올바르게 조정할 수 있다.

### 3. 내부 동작 메커니즘

1. **Minor fault**: 페이지가 물리 메모리에 있거나(공유/COW) 새로 0으로 채우면 되는 경우. 디스크 I/O 없이 PTE만 갱신한다.
2. **Major fault**: 페이지가 스왑이나 파일에서 읽어야 하는 경우. 디스크/SSD 지연이 발생한다.
3. 페이지 교체 정책이 희생 페이지를 고르고, dirty면 write-back 후 프레임을 재사용한다.
4. Working Set은 최근 일정 시간 동안 참조된 페이지 집합이다. 프로세스들의 Working Set 합이 물리 메모리를 넘으면 스래싱이 시작된다.
5. 스래싱에서는 페이지 폴트와 스왑 I/O가 폭증하고, CPU는 I/O 대기로 유휴해 보인다. 처리량이 급감한다.
6. 완화: 메모리 증설, 프로세스 수/동시성 제한, swap 압력 조정, 더 작은 Working Set(배치 크기 축소), 캐시 축소.

### 4. 비교와 트레이드오프

| 구분 | Minor fault | Major fault |
| :--- | :--- | :--- |
| 디스크 I/O | 없음 | 있음 |
| 예시 | COW, demand-zero | 스왑인, 파일 매핑 |
| 비용 | 상대적으로 작음 | 매우 큼 |
| 지표 | minflt | majflt |

### 5. 코드 예시

```bash
# 프로세스별 major/minor fault 확인
ps -o pid,min_flt,maj_flt,comm -p 1234
# 시스템 전체 페이징 활동
vmstat 1
# si/so 열이 스왑 in/out (KB/s)
```

컨테이너에서 RSS가 limit에 가까우면 커널이 페이지를 회수하며 major fault가 늘 수 있다. `memory.current`, `memory.events`를 함께 본다.

### 6. 흔한 오개념

- **오개념**: 페이지 폴트는 모두 디스크를 읽는 느린 작업이다.
  - **실제**: minor fault는 디스크 I/O 없이 PTE만 갱신한다. major fault만 스왑/파일 I/O를 동반한다.
- **오개념**: 스래싱은 CPU 사용률 100%로 나타난다.
  - **실제**: 오히려 I/O 대기로 CPU 유휴가 늘고 처리량이 떨어진다. load average는 높지만 CPU 사용률은 낮을 수 있다.
- **오개념**: swap을 켜면 메모리 부족이 항상 해결된다.
  - **실제**: swap은 느린 backing store다. Working Set이 실제 RAM을 크게 초과하면 스래싱으로 성능이 붕괴한다.

### 7. 엣지 케이스

- `madvise(MADV_DONTNEED)`나 `MADV_FREE`는 페이지 회수 힌트를 준다.
- THP(Transparent Huge Pages)는 TLB 효율을 높이지만 지연 스파이크를 만들 수 있다.
- cgroup v2 `memory.high`는 즉시 OOM 대신 회수 압력을 주어 스래싱을 유발할 수 있다.

### 8. 인출 체크포인트

- [ ] minor fault와 major fault를 구분했는가
- [ ] Working Set과 스래싱의 관계를 설명했는가
- [ ] 스래싱 완화 방법을 두 가지 이상 제시했는가

### 9. 원문 근거

- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## CPU 스케줄링과 CFS

- **ID**: `os.scheduling-cfs` · **난이도**: ★★★☆☆ · **빈출**: 4/5 · **품질**: curated
- **English**: CPU Scheduling, CFS, vruntime, Preemption, Priority, Fairness

### 1. 한 줄 핵심 정의

CPU 스케줄러는 실행 가능한 태스크 중 다음에 CPU를 줄 대상을 고르는 커널 정책이며, 리눅스 CFS는 가중치로 정규화한 가상 실행 시간(vruntime)이 가장 작은 태스크를 골라 공정성을 근사한다.

### 2. 왜 필요한가

지연 시간에 민감한 서버와 배치 작업이 같은 CPU를 나눠 쓸 때, 스케줄링 정책을 이해해야 우선순위·affinity·nice 값을 올바르게 설정하고 응답 지연과 처리량을 조절할 수 있다.

### 3. 내부 동작 메커니즘

1. 태스크는 running, runnable, sleeping, stopped 등의 상태를 오간다. 러너블 태스크는 run queue에 들어간다.
2. CFS는 각 태스크의 가중치(nice 값으로 결정)를 기준으로 vruntime을 누적한다. 실제 실행 시간을 가중치로 나눈 값이 작을수록 CPU를 덜 받은 것으로 본다.
3. 스케줄러는 red-black tree에서 vruntime이 가장 작은 태스크를 선택한다. 실행할수록 vruntime이 커져 트리 오른쪽으로 이동한다.
4. 타임 슬라이스는 고정 값이 아니라 러너블 태스크 수와 가중치에 따라 동적으로 정해진다.
5. 새로 깨어난 태스크는 run queue의 최소 vruntime 근처로 보정해 기아를 줄인다.
6. 실시간 태스크는 SCHED_FIFO/SCHED_RR로 CFS보다 높은 우선순위를 가진다. 잘못 설정하면 시스템 전체가 멈출 수 있다.
7. 멀티코어에서는 load balancing과 affinity로 run queue 간 부하를 맞춘다.

### 4. 비교와 트레이드오프

| 정책 | 목표 | 특징 |
| :--- | :--- | :--- |
| CFS | 공정성 | vruntime 기반, 일반 태스크 |
| SCHED_FIFO | 실시간 우선순위 | 선점 없음, 매우 위험 |
| SCHED_RR | 실시간 라운드로빈 | 타임 슬라이스 있음 |
| SCHED_BATCH | 처리량 | 깨어남 지연 허용 |
| SCHED_IDLE | 최저 우선순위 | 남는 CPU만 사용 |

### 5. 코드 예시

```bash
# nice 값으로 가중치 조정 (-20 높음 ~ 19 낮음)
nice -n 10 long-running-job
renice -n 5 -p 1234

# 실시간 정책 확인
chrt -p 1234
# CPU affinity 고정
taskset -c 0-3 bun server.ts
```

### 6. 흔한 오개념

- **오개념**: nice 값이 낮을수록 CPU를 덜 받는다.
  - **실제**: nice -20이 가장 높은 우선순위, 19가 가장 낮다. “nice하게 양보할수록 값이 크다”고 기억하면 된다.
- **오개념**: CFS는 타임 슬라이스를 고정해 라운드로빈한다.
  - **실제**: vruntime을 기준으로 가장 덜 실행된 태스크를 고르고, 슬라이스도 태스크 수와 가중치에 따라 동적으로 계산한다.
- **오개념**: 실시간 우선순위를 높이면 항상 좋아진다.
  - **실제**: 실시간 태스크가 CPU를 독점하면 커널 스레드와 시스템 서비스가 굶어 시스템이 멈출 수 있다. watchdog과 제한이 필요하다.

### 7. 엣지 케이스

- cgroup CPU quota는 CFS bandwidth control로 구현되며, 스로틀링이 발생하면 지연이 튈 수 있다.
- `load average`는 러너블+언인터럽터블 태스크 수를 포함하므로 CPU 사용률과 다르다.
- 컨테이너에서 `nproc`은 호스트 코어를 보여줄 수 있어 Java/Go 런타임의 기본 스레드 수가 과도해질 수 있다.

### 8. 인출 체크포인트

- [ ] CFS가 vruntime으로 공정성을 근사하는 방식을 설명했는가
- [ ] nice 값과 우선순위의 방향을 설명했는가
- [ ] 실시간 스케줄링의 위험과 cgroup 스로틀링을 언급했는가

### 9. 원문 근거

- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md
- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md

---

## 编译器扩展与标准对齐控制

- **ID**: `os.topic-13ox` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: C++11, PackedHeader

### 1. 한 줄 핵심 정의

编译器扩展：#pragma pack(n)，将随后定义的 struct/class/union 的成员最大对齐限制为 n 字节。 标准对齐控制： alignas(k)，要求类型或变量至少按 k 字节对齐（向上取整到 ≥ 自然对齐）。 alignof(T)，获取类型 T 的自然对齐要求（编译时常量）。

### 2. 왜 필요한가

‘编译器扩展与标准对齐控制’은(는) huihut/interview의 `docs/README.md` 원문 “➕ C/C++ > 编译器扩展与标准对齐控制”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

* 编译器扩展：`#pragma pack(n)`，将随后定义的 `struct`/`class`/`union` 的成员最大对齐限制为 n 字节。
* 标准对齐控制：
    * `alignas(k)`，要求类型或变量至少按 k 字节对齐（向上取整到 ≥ 自然对齐）。
    * `alignof(T)`，获取类型 T 的自然对齐要求（编译时常量）。

特性    |#pragma pack|alignas
--------|--------------|------------
标准化  |❌ 编译器扩展  |   ✅ C++11标准
对齐方向|⬇️ 只能减小对齐|    ⬆️ 只能增大对齐
可移植性|❌ 编译器依赖  |   ✅ 跨平台
作用范围|🔄 影响整个结构|   🎯 可针对单个成员
性能影响|⚠️ 可能降低内存访问速度|   ⚠️ 过度对齐浪费空间

使用

```cpp
#include <cstddef>
#include <iostream>

#pragma pack(push, 1)             // 最大对齐 1 字节，紧凑布局
struct PackedHeader {
    uint16_t len;                // offset 0
    uint32_t id;                 // offset 2
};
#pragma pack(pop)

struct alignas(8) Align8 {
    double  value;               // offset 0, 占 8 字节
    int     flag;                // offset 8
};

int main() {
    std::cout << "PackedHeader size: " << sizeof(PackedHeader) << "\n"; // 6
    std::cout << "Align8 size: " << sizeof(Align8) << "\n";             // 16
}
```

### 5. 코드 예시

```cpp
#include <cstddef>
#include <iostream>

#pragma pack(push, 1)             // 最大对齐 1 字节，紧凑布局
struct PackedHeader {
    uint16_t len;                // offset 0
    uint32_t id;                 // offset 2
};
#pragma pack(pop)

struct alignas(8) Align8 {
    double  value;               // offset 0, 占 8 字节
    int     flag;                // offset 8
};

int main() {
    std::cout << "PackedHeader size: " << sizeof(PackedHeader) << "\n"; // 6
    std::cout << "Align8 size: " << sizeof(Align8) << "\n";             // 16
}
```

### 8. 인출 체크포인트

- [ ] ‘编译器扩展与标准对齐控制’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘编译器扩展与标准对齐控制’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘编译器扩展与标准对齐控制’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L286` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L293` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## 虚析构函数

- **ID**: `os.topic-1mmm` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Shape, Shape

### 1. 한 줄 핵심 정의

虚析构函数是为了解决基类的指针指向派生类对象，并用基类的指针删除派生类对象。

### 2. 왜 필요한가

‘虚析构函数’은(는) huihut/interview의 `docs/README.md` 원문 “➕ C/C++ > 虚析构函数”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

虚析构函数是为了解决基类的指针指向派生类对象，并用基类的指针删除派生类对象。

虚析构函数使用

```cpp
class Shape
{
public:
    Shape();                    // 构造函数不能是虚函数
    virtual double calcArea();
    virtual ~Shape();           // 虚析构函数
};
class Circle : public Shape     // 圆形类
{
public:
    virtual double calcArea();
    ...
};
int main()
{
    Shape * shape1 = new Circle(4.0);
    shape1->calcArea();    
    delete shape1;  // 因为Shape有虚析构函数，所以delete释放内存时，先调用子类析构函数，再调用基类析构函数，防止内存泄漏。
    shape1 = NULL;
    return 0;
}
```

### 5. 코드 예시

```cpp
class Shape
{
public:
    Shape();                    // 构造函数不能是虚函数
    virtual double calcArea();
    virtual ~Shape();           // 虚析构函数
};
class Circle : public Shape     // 圆形类
{
public:
    virtual double calcArea();
    ...
};
int main()
{
    Shape * shape1 = new Circle(4.0);
    shape1->calcArea();    
    delete shape1;  // 因为Shape有虚析构函数，所以delete释放内存时，先调用子类析构函数，再调用基类析构函数，防止内存泄漏。
    shape1 = NULL;
    return 0;
}
```

### 8. 인출 체크포인트

- [ ] ‘虚析构函数’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘虚析构函数’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘虚析构函数’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L879` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L886` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## array

- **ID**: `os.array-12dw` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: array

### 1. 한 줄 핵심 정의

array 是固定大小的顺序容器，它们保存了一个以严格的线性顺序排列的特定数量的元素。

### 2. 왜 필요한가

‘array’은(는) huihut/interview의 `STL/README.md` 원문 “容器（containers） > array”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

array 是固定大小的顺序容器，它们保存了一个以严格的线性顺序排列的特定数量的元素。

方法|含义
---|---
begin|返回指向数组容器中第一个元素的迭代器
end|返回指向数组容器中最后一个元素之后的理论元素的迭代器
rbegin|返回指向数组容器中最后一个元素的反向迭代器
rend|返回一个反向迭代器，指向数组中第一个元素之前的理论元素
cbegin|返回指向数组容器中第一个元素的常量迭代器（const_iterator）
cend|返回指向数组容器中最后一个元素之后的理论元素的常量迭代器（const_iterator）
crbegin|返回指向数组容器中最后一个元素的常量反向迭代器（const_reverse_iterator）
crend|返回指向数组中第一个元素之前的理论元素的常量反向迭代器（const_reverse_iterator）
size|返回数组容器中元素的数量
max_size|返回数组容器可容纳的最大元素数
empty|返回一个布尔值，指示数组容器是否为空
operator[]|返回容器中第 n（参数）个位置的元素的引用
at|返回容器中第 n（参数）个位置的元素的引用
front|返回对容器中第一个元素的引用
back|返回对容器中最后一个元素的引用
data|返回指向容器中第一个元素的指针
fill|用 val（参数）填充数组所有元素
swap|通过 x（参数）的内容交换数组的内容
get（array）|形如 `std::get<0>(myarray)`；传入一个数组容器，返回指定位置元素的引用
relational operators (array)|形如 `arrayA > arrayB`；依此比较数组每个元素的大小关系

> 보강 출처: huihut/interview/STL/STL.md

array是固定大小的顺序容器，它们保存了一个以严格的线性顺序排列的特定数量的元素。

在内部，一个数组除了它所包含的元素（甚至不是它的大小，它是一个模板参数，在编译时是固定的）以外不保存任何数据。存储大小与用语言括号语法（[]）声明的普通数组一样高效。这个类只是增加了一层成员函数和全局函数，所以数组可以作为标准容器使用。

与其他标准容器不同，数组具有固定的大小，并且不通过分配器管理其元素的分配：它们是封装固定大小数组元素的聚合类型。因此，他们不能动态地扩大或缩小。

零大小的数组是有效的，但是它们不应该被解除引用（成员的前面，后面和数据）。

与标准库中的其他容器不同，交换两个数组容器是一种线性操作，它涉及单独交换范围内的所有元素，这通常是相当低效的操作。另一方面，这允许迭代器在两个容器中的元素保持其原始容器关联。

数组容器的另一个独特特性是它们可以被当作元组对象来处理：array头部重载get函数来访问数组元素，就像它是一个元组，以及专门的tuple_size和tuple_element类型。

```cpp
template < class T, size_t N > class array;
```

### 5. 코드 예시

```cpp
template < class T, size_t N > class array;
```

### 8. 인출 체크포인트

- [ ] ‘array’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘array’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘array’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/STL/README.md#L5` — https://github.com/huihut/interview/blob/HEAD/STL/README.md
- `huihut/interview/STL/STL.md#L24` — https://github.com/huihut/interview/blob/HEAD/STL/STL.md

---

## Bin2Dec — 설계 요구사항

- **ID**: `os.bin2dec-설계-요구사항-1pbn` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Bin2Dec, Bin2Dec

### 1. 한 줄 핵심 정의

Binary is the number system all digital computers are based on. Therefore it's important for developers to understand binary, or base 2, mathematics. The purpose of Bin2Dec is to provide practice and understanding of how binary calculations.

### 2. 왜 필요한가

‘Bin2Dec — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/Bin2Dec-App.md` 원문 “Bin2Dec”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Bin2Dec

**Tier:** 1-Beginner

Binary is the number system all digital computers are based on.
Therefore it's important for developers to understand binary, or base 2,
mathematics. The purpose of Bin2Dec is to provide practice and
understanding of how binary calculations.

Bin2Dec allows the user to enter strings of up to 8 binary digits, 0's
and 1's, in any sequence and then displays its decimal equivalent.

This challenge requires that the developer implementing it follow these
constraints:

-   Arrays may not be used to contain the binary digits entered by the user
-   Determining the decimal equivalent of a particular binary digit in the
    sequence must be calculated using a single mathematical function, for
    example the natural logarithm. It's up to you to figure out which function
    to use.

## User Stories

-   [ ] User can enter up to 8 binary digits in one input field
-   [ ] User must be notified if anything other than a 0 or 1 was entered
-   [ ] User views the results in a single output field containing the decimal (base 10) equivalent of the binary number that was entered

## Bonus features

-   [ ] User can enter a variable number of binary digits

## Useful links and resources

[Binary number system](https://en.wikipedia.org/wiki/Binary_number)

## Example projects

Try not to view this until you've developed your own solution:

-   [Binary to decimal conversion program for beginners](https://www.youtube.com/watch?v=YMIALQE26KQ)
-   [Binary to Decimal converter using React](https://github.com/email2vimalraj/Bin2Dec)
-   [Binary to Decimal converter with plain html, js and css](https://grfreire.github.io/Bin2Dec/)
-   [Binary to Decimal converter using Flutter & Dart](https://github.com/israelss/AppIdeasCollection/tree/master/Tier1/Bin2Dec)
    -   [Live preview built with Flutter for Web](https://bin2dec.web.app/#/)
-   [Binary to Decimal converter using React](https://github.com/geoffctn/Bin2Dec)
-   [Matrix-like Binary to Decimal converter using Angular](https://github.com/ZangiefWins/MatrixBin2Dec)
    -   [Live preview on heroku](https://matrix-bin2dec.herokuapp.com/)

### 8. 인출 체크포인트

- [ ] ‘Bin2Dec — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Bin2Dec — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Bin2Dec — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/Bin2Dec-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/Bin2Dec-App.md

---

## Calculator — 설계 요구사항

- **ID**: `os.calculator-설계-요구사항-1m6o` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Calculator, Calculator

### 1. 한 줄 핵심 정의

Calculators are not only one of the most useful tools available, but they are also a great way to understand UI and event processing in an application. In this problem you will create a calculator that supports basic arithmetic calculations on integers.

### 2. 왜 필요한가

‘Calculator — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/Calculator-App.md` 원문 “Calculator”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Calculator

**Tier:** 1-Beginner

Calculators are not only one of the most useful tools available, but they are
also a great way to understand UI and event processing in an application. In
this problem you will create a calculator that supports basic arithmetic
calculations on integers. 

The styling is up to you so use your imagination and get creative! You might
also find it worth your time to experiment with the calculator app on your
mobile device to better understand basic functionality and edge cases.

### Constraints

- You may not use the `eval()` function to execute calculations

## User Stories

-   [ ] User can see a display showing the current number entered or the
result of the last operation.
-   [ ] User can see an entry pad containing buttons for the digits 0-9, 
operations - '+', '-', '/', and '=', a 'C' button (for clear), and an 'AC'
button (for clear all).
-   [ ] User can enter numbers as sequences up to 8 digits long by clicking on
digits in the entry pad. Entry of any digits more than 8 will be ignored.
-   [ ] User can click on an operation button to display the result of that
operation on:
    * the result of the preceding operation and the last number entered OR
    * the last two numbers entered OR
    * the last number entered
-   [ ] User can click the 'C' button to clear the last number or the last
operation. If the users last entry was an operation the display will be
updated to the value that preceded it.
-   [ ] User can click the 'AC' button to clear all internal work areas and
to set the display to 0.
-   [ ] User can see 'ERR' displayed if any operation would exceed the 
8 digit maximum.

## Bonus features

-   [ ] User can click a '+/-' button to change the sign of the number that is
currently displayed.
-   [ ] User can see a decimal point ('.') button on the entry pad to that 
allows floating point numbers up to 3 places to be entered and operations to
be carried out to the maximum number of decimal places entered for any one
number.

## Useful links and resources

- [Calculator (Wikipedia)](https://en.wikipedia.org/wiki/Calculator)
- [MDN](https://developer.mozilla.org/en-US/)

## Example projects

- [BHMBS - JS-Neumorphic-Calculator](https://barhouum7.github.io/JS-Neumorphic-Calc.github.io/)
- [Javascript iOS Style Calculator](https://codepen.io/ssmkhrj/full/jOWBQqO)
- [Javascript Calculator](https://codepen.io/giana/pen/GJMBEv)
- [React Calculator](https://codepen.io/mjijackson/pen/xOzyGX)
- [Javascript-CALC](https://github.com/x0uter/javascript-calc)
- [Sample Calculator](https://sevlasnog.github.io/sample-calculator)
- [Python Calculator](https://github.com/kana800/Side-Projects/tree/master/1-Beginner/calculator)

### 8. 인출 체크포인트

- [ ] ‘Calculator — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Calculator — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Calculator — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/Calculator-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/Calculator-App.md

---

## Card-Memory-Game — 설계 요구사항

- **ID**: `os.card-memory-game-설계-요구사항-1l2t` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Card-Memory-Game, Card-Memory-Game

### 1. 한 줄 핵심 정의

Card memory is a game where you have to click on a card to see what image is underneath it and try to find the matching image underneath the other cards.

### 2. 왜 필요한가

‘Card-Memory-Game — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/Card-Memory-Game.md` 원문 “Card-Memory-Game”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Card-Memory-Game

**Tier:** 2-Intermediate

Card memory is a game where you have to click on a card to see what image is underneath it and try to find the matching image underneath the other cards.

## User Stories

-   [ ] User can see a grid with n x n cards (`n` is an integer). All the cards are faced down initially (`hidden` state)
-   [ ] User can click a button to start the game. When this button is clicked, a timer will start
-   [ ] User can click on any card to unveil the image that is underneath it (change it to `visible` state). The image will be displayed until the user clicks on a 2nd card

When the User clicks on the 2nd card:

-   [ ] If there is a match, the 2 cards will be eliminated from the game (either hide/remove them or leave them in the `visible` state)
-   [ ] If there isn't a match, the 2 cards will flip back to their original state (`hidden` state)
-   [ ] When all the matches have been found, the User can see a dialog box showing a Congratulations message with a counter displaying the time it took to finish the game

## Bonus features

-   [ ] Use can choose between multiple levels of difficulty (Easy, Medium, Hard). Increased difficulty means: decreasing the time available to complete and/or increasing the number of cards
-   [ ] User can see the game statistics (nr. of times he won / he lost, best time for each level)

## Useful links and resources

-   [Wikipedia](<https://en.wikipedia.org/wiki/Concentration_(game)>)

## Example projects

-   [Flip - card memory game](https://codepen.io/zerospree/full/bNWbvW)
-   [Memory Game](https://jdmedlock.github.io/memorygame/)
-   [SMB3 Memory Card Game](https://codepen.io/hexagoncircle/full/OXBJxV)
-   [BHMBS - Memory Game](https://barhouum7.github.io/JS-MemoryGame.github.io/)

### 8. 인출 체크포인트

- [ ] ‘Card-Memory-Game — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Card-Memory-Game — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Card-Memory-Game — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/Card-Memory-Game.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/Card-Memory-Game.md

---

## Chat App — 설계 요구사항

- **ID**: `os.chat-app-설계-요구사항-1rpp` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Chat App, Chat App

### 1. 한 줄 핵심 정의

Real-time chat interface where multiple users can interact with each other by sending messages.

### 2. 왜 필요한가

‘Chat App — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/3-Advanced/Chat-App.md` 원문 “Chat App”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Chat App

**Tier:** 3-Advanced

Real-time chat interface where multiple users can interact with each other by sending messages.

As a MVP(Minimum Viable Product) you can focus on building the Chat interface. Real-time functionality can be added later (the bonus features).

## User Stories

-   [ ] User is prompted to enter a username when he visits the chat app. The username will be stored in the application
-   [ ] User can see an `input field` where he can type a new message
-   [ ] By pressing the `enter` key or by clicking on the `send` button the text will be displayed in the `chat box` alongside his username (e.g. `John Doe: Hello World!`)

## Bonus features

-   [ ] The messages will be visible to all the Users that are in the chat app (using WebSockets)
-   [ ] When a new User joins the chat, a message is displayed to all the existing Users
-   [ ] Messages are saved in a database
-   [ ] User can send images, videos and links which will be displayed properly
-   [ ] User can select and send an emoji
-   [ ] Users can chat in private
-   [ ] Users can join `channels` on specific topics

## Useful links and resources

-   [Socket.io](https://socket.io)
-   [How to build a React.js chat app in 10 minutes - article](https://medium.freecodecamp.org/how-to-build-a-react-js-chat-app-in-10-minutes-c9233794642b)
-   [Build a chat application like Slack - React / JavaScript Tutorial - Youtube](https://www.youtube.com/watch?v=a-JKj7m2LIo)
-   [Socket.io Chat App Using Websockets - Youtube Tutorial](https://www.youtube.com/watch?v=tHbCkikFfDE)

## Example projects

-   [Chatty2](https://web-chatty.herokuapp.com/)
-   [Simple TCP Socket based Chat application](https://github.com/dularish/Simple-TCP-Socket-based-Chat-App)

### 8. 인출 체크포인트

- [ ] ‘Chat App — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Chat App — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Chat App — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/3-Advanced/Chat-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/3-Advanced/Chat-App.md

---

## Christmas Lights — 설계 요구사항

- **ID**: `os.christmas-lights-설계-요구사항-dkgz` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Christmas Lights, Christmas Lights

### 1. 한 줄 핵심 정의

The ChristmasLights application relies on your development talents to create a mesmerizing light display. Your task is to draw seven colored circles in a row and based on a timer change the intensity of each circle. When a circle is brightened it's predecessor returns to its normal intensity.

### 2. 왜 필요한가

‘Christmas Lights — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/Christmas-Lights-App.md` 원문 “Christmas Lights”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Christmas Lights

**Tier:** 1-Beginner

The ChristmasLights application relies on your development talents to create
a mesmerizing light display. Your task is to draw seven colored circles
in a row and based on a timer change the intensity of each circle. When
a circle is brightened it's predecessor returns to its normal intensity.

This simulates the effect of a string of rippling lights, similar to the ones
displayed during the Christmas Holidays.

## User Stories

-   [ ] User can press a button to start and stop the display
-   [ ] User can change the interval of time controlling the change in intensity

## Bonus features

-   [ ] User can select the color used to fill each circle
-   [ ] User can specify the intensity value
-   [ ] User can change the size of any circle in the row
-   [ ] User can specify the number of rows to be included in the display. From
        one to seven rows can be chosen

## Useful links and resources

-   [Sample Image](https://previews.123rf.com/images/whiterabbit/whiterabbit1003/whiterabbit100300020/6582600-seven-color-balls-red-orange-yellow-green-cyan-blue-and-magenta-in-a-row-on-a-white-background.jpg)
-   [Adafruit LED Matrix](https://cdn-shop.adafruit.com/970x728/1487-02.jpg)

## Example projects

[PureCSSChristmasLights](https://codepen.io/tobyj/pen/QjvEex)
[Christmas Lights](https://codepen.io/irfanezani_/pen/mdeLpKo)

### 8. 인출 체크포인트

- [ ] ‘Christmas Lights — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Christmas Lights — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Christmas Lights — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/Christmas-Lights-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/Christmas-Lights-App.md

---

## ColorCycle — 설계 요구사항

- **ID**: `os.colorcycle-설계-요구사항-1i1y` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: ColorCycle, ColorCycle

### 1. 한 줄 핵심 정의

The use of color plays a major role in an applications User Interface and User Experience (UI/UX). ColorCycle seeks to help WebDev's better understand RBG colors by making small changes to a colored box over time.

### 2. 왜 필요한가

‘ColorCycle — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/Color-Cycle-App.md` 원문 “ColorCycle”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# ColorCycle

**Tier:** 1-Beginner

The use of color plays a major role in an applications User Interface and
User Experience (UI/UX). ColorCycle seeks to help WebDev's better understand
RBG colors by making small changes to a colored box over time.

This app draws a box filled with a user specified color and makes small changes
over time also based on user input. In other words, from cycles through
changes to the originally specified color. These changes allow the user to
experience the visual impact different changes to the individual parts of
an RGB color specification (e.g. `#000000` color code).

## User Stories

-   [ ] User can specify a starting fill color as a six hexadecimal standard
        CSS color code in three individual components of two digits each - red,
        blue, and green
-   [ ] User can specify an increment value for each color component that will
        be added to that component every .25 second
-   [ ] User can see the box containing the fill color change every .25 seconds
-   [ ] User can only change the color components and their increments when
        the app is stopped
-   [ ] User can start and stop the fill operation using a button whose name
        changes to 'Start' when stopped and 'Stop' when started
-   [ ] User will receive an warning if something other than hexadecimal digits
        are entered for the color components

## Bonus features

-   [ ] User can change the time interval between color changes
-   [ ] User can specify the color encoding format used from RGB to another format like HSL

## Useful links and resources

[CSS Color Codes](https://qhmit.com/css/css_color_codes.cfm)

## Example projects

[CSS Color Changing Background](https://codepen.io/SoumyajitChand/pen/wjKVed)

### 8. 인출 체크포인트

- [ ] ‘ColorCycle — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘ColorCycle — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘ColorCycle — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/Color-Cycle-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/Color-Cycle-App.md

---

## CSV2JSON — 설계 요구사항

- **ID**: `os.csv2json-설계-요구사항-09oe` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: CSV2JSON, CSV2JSON

### 1. 한 줄 핵심 정의

In the JSON2CSV application you translated JSON to a comma separated value (CSV) format. The objective of CSV2JSON is to reverse that process by converting a block of CSV text to JSON.

### 2. 왜 필요한가

‘CSV2JSON — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/CSV2JSON-App.md` 원문 “CSV2JSON”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# CSV2JSON

**Tier:** 1-Beginner

In the [JSON2CSV](./JSON2CSV-App.md) application you translated JSON 
to a comma separated value (CSV) format. The objective of CSV2JSON is to 
reverse that process by converting a block of CSV text to JSON.

In CSV2JSON you'll start by copying the JSON2CSV app you created and then
modify it to allow CSV to JSON conversion as well the JSON to CSV conversion
that's already present. In additional to providing a useful function, this
challenge will also give you practice in modifying existing applications to
add new functionality.

### Constraints ###

- Read the user stories below carefully. Some of the functionality created
for JSON2CSV will need to be modified.
- You may not use any libraries or packages designed to perform this type of
conversion.
- Nested JSON structures are not supported.

## User Stories

-   [ ] User can paste CSV syntax into a text box
-   [ ] User can click a 'Convert to JSON' button to validate the CSV text box and convert it to JSON
-   [ ] User can see an warning message if the CSV text box is empty or if it doesn't contain valid CSV
-   [ ] User can see the converted CSV in the JSON text box

### Stories already implemented in JSON2CSV 
-   [ ] User can paste JSON syntax into a text box
-   [ ] User can click a 'Convert to CSV' button to validate the JSON text box and convert it to CSV
-   [ ] User can see an warning message if the JSON text box is empty or if it doesn't contain valid JSON
-   [ ] User can click a 'Clear' button to clear the contents of both the JSON and CSV text boxes.

## Bonus features

-   [ ] User can enter the path to the CSV file on the local file system in a text box
-   [ ] User can click a 'Open CSV' button to load file containing the CSV into the text box
-   [ ] User can see a warning message if the CSV file is not found
-   [ ] User can click a 'Save CSV' button to save the CSV file to the file entered in the same text box used for opening the CSV file
-   [ ] User can see a warning message if the CSV text box is empty or if the save operation failed.
-   [ ] User can enter the path to the JSON file on the local file system in a text box
-   [ ] User can click a 'Open JSON' button to load file containing the JSON into the text box
-   [ ] User can see a warning message if the JSON file is not found
-   [ ] User can click a 'Save JSON' button to save the JSON file to the  file entered in the same text box used for opening the JSON file
-   [ ] User can see a warning message if the JSON text box is empty or if the save operation failed.

## Useful links and resources

- [Comma Separated Values (CSV)](https://en.wikipedia.org/wiki/Comma-separated_values)
- [JavaScript Object Notation (JSON)](https://www.json.org/)
- [Saving a file with pure JS](https://codepen.io/davidelrizzo/pen/cxsGb)
- [Reading files in Javascript](https://codepen.io/jduprey/details/xbale)

## Example projects

- [CSV to JSON Converter](https://codepen.io/JFarrow/pen/CAwyo)
- [JSV Converter](https://gpaiva00.github.io/json-csv)

### 8. 인출 체크포인트

- [ ] ‘CSV2JSON — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘CSV2JSON — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘CSV2JSON — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/CSV2JSON-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/CSV2JSON-App.md

---

## Currency Converter — 설계 요구사항

- **ID**: `os.currency-converter-설계-요구사항-ge8m` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Currency Converter, Currency Converter

### 1. 한 줄 핵심 정의

A currency converter is used to convert an amount in one currency to its corresponding value in another currency using their current exchange rate, for example it can be used to calculate the value of 100 US Dollars in Euros. Current exchange rates are usually provided by banks and other financial service providers, they also (in some cases) offer free and paid APIs for developers to get current and historical excha…

### 2. 왜 필요한가

‘Currency Converter — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/Currency-Converter.md` 원문 “Currency Converter”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Currency Converter

**Tier:** 2-Intermediate

A currency converter is used to convert an amount in one currency to its corresponding value in another currency using their current exchange rate, for example it can be used to calculate the value of 100 US Dollars in Euros. Current exchange rates are usually provided by banks and other financial service providers, they also (in some cases) offer free and paid APIs for developers to get current and historical exchange rates between two or more currencies.

## User Stories

-   [ ] User can enter up to 9 digits to represent the amount to convert in a source input field
-   [ ] User can view a sorted list of available currencies and select the currency to convert from in a source drop-down list
-   [ ] User can view a sorted list of available currencies and select the currency to convert to in a destination drop-down list
-   [ ] User views the value (rounded to two decimal places) of the source amount converted to the destination currency in a single output field as soon as either the input value, the source currency, or the destination currency is changed.
-   [ ] User must be alerted if the input is not a number

## Bonus features

-   [ ] User should be able to swap the values of the source and destination drop-down lists on the click of a button

## Useful links and resources

- [Free currency converter API](https://free.currencyconverterapi.com/)
- [XE currency converter](https://www.xe.com/)
- [How to use fetch API](https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch) to fetch data

## Example projects
- [Currency Converter](https://acodedoer.github.io/currency-converter/)
- [Currency converter code](https://github.com/acodedoer/currency-converter)

### 8. 인출 체크포인트

- [ ] ‘Currency Converter — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Currency Converter — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Currency Converter — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/Currency-Converter.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/Currency-Converter.md

---

## deque

- **ID**: `os.deque-yfs7` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: deque

### 1. 한 줄 핵심 정의

deque（['dek]）（双端队列）是double-ended queue 的一个不规则缩写。deque是具有动态大小的序列容器，可以在两端（前端或后端）扩展或收缩。

### 2. 왜 필요한가

‘deque’은(는) huihut/interview의 `STL/README.md` 원문 “容器（containers） > deque”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

deque（['dek]）（双端队列）是double-ended queue 的一个不规则缩写。deque是具有动态大小的序列容器，可以在两端（前端或后端）扩展或收缩。

方法|含义
---|---
deque|构造函数
push_back|在当前的最后一个元素之后 ，在 deque 容器的末尾添加一个新元素
push_front|在 deque 容器的开始位置插入一个新的元素，位于当前的第一个元素之前
pop_back|删除 deque 容器中的最后一个元素，有效地将容器大小减少一个
pop_front|删除 deque 容器中的第一个元素，有效地减小其大小
emplace_front|在 deque 的开头插入一个新的元素，就在其当前的第一个元素之前
emplace_back|在 deque 的末尾插入一个新的元素，紧跟在当前的最后一个元素之后

> 보강 출처: huihut/interview/STL/STL.md

deque（['dek]）（双端队列）是double-ended queue 的一个不规则缩写。deque是具有动态大小的序列容器，可以在两端（前端或后端）扩展或收缩。

特定的库可以以不同的方式实现deques，通常作为某种形式的动态数组。但是在任何情况下，它们都允许通过随机访问迭代器直接访问各个元素，通过根据需要扩展和收缩容器来自动处理存储。

因此，它们提供了类似于vector的功能，但是在序列的开始部分也可以高效地插入和删除元素，而不仅仅是在结尾。但是，与vector不同，deques并不保证将其所有元素存储在连续的存储位置：deque通过偏移指向另一个元素的指针访问元素会导致未定义的行为。

两个vector和deques提供了一个非常相似的接口，可以用于类似的目的，但内部工作方式完全不同：虽然vector使用单个数组需要偶尔重新分配以增长，但是deque的元素可以分散在不同的块的容器，容器在内部保存必要的信息以提供对其任何元素的持续时间和统一的顺序接口（通过迭代器）的直接访问。因此，deques在内部比vector更复杂一点，但是这使得他们在某些情况下更有效地增长，尤其是在重新分配变得更加昂贵的很长序列的情况下。

对于频繁插入或删除开始或结束位置以外的元素的操作，deques表现得更差，并且与列表和转发列表相比，迭代器和引用的一致性更低。

deque上常见操作的复杂性（效率）如下： 

* 随机访问 - 常数O(1) 
* 在结尾或开头插入或移除元素 - 摊销不变O(1) 
* 插入或移除元素 - 线性O(n)
```cpp
template < class T, class Alloc = allocator<T> > class deque;
```
![](https://images0.cnblogs.com/blog/559453/201401/092150340824.png)

### 5. 코드 예시

```cpp
template < class T, class Alloc = allocator<T> > class deque;
```

### 8. 인출 체크포인트

- [ ] ‘deque’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘deque’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘deque’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/STL/README.md#L74` — https://github.com/huihut/interview/blob/HEAD/STL/README.md
- `huihut/interview/STL/STL.md#L1639` — https://github.com/huihut/interview/blob/HEAD/STL/STL.md

---

## Dollars To Cents — 설계 요구사항

- **ID**: `os.dollars-to-cents-설계-요구사항-2evf` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Dollars, Cents

### 1. 한 줄 핵심 정의

Converting dollars to cents would enable you to practice your fundamental knowledge of programming. Loops, if conditions and a simple algorithm will be used. Your task is to let the user input a dollar value (float), assuming that it can also accept extra cents (ex. $2.75), and convert it into an integer (in this case, if $2.75 = 275). After this, convert into coins with the sub-type of dollars: penny, nickel, dime…

### 2. 왜 필요한가

‘Dollars To Cents — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/Dollars-To-Cents-App.md` 원문 “Dollars To Cents”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Dollars To Cents

**Tier:** 1-Beginner

Converting dollars to cents would enable you to practice your fundamental knowledge of programming. Loops, if conditions and a simple algorithm will be used.
Your task is to let the user input a dollar value (float), assuming that it can also accept extra cents (ex. $2.75), and convert it into an integer (in this case, if $2.75 = 275). After this, convert into coins with the sub-type of dollars: penny, nickel, dime and quarter. Use an algorithm that would divide the dollar value to the four coin types, and output few coins as possible.

The challenge: Try this without using any frameworks.

(EX. If you have $0.58, I would have 4 coins: 2 quarters, 0 dimes, 1 nickel and 3 pennies)

## User Stories

-   [ ] User can enter a dollar value
-   [ ] User can see the total cents from the converted dollar value

## Bonus features

-   [ ] User can see how many were pennies, nickels, quarters and dimes from the total cents

## Useful links and resources

-   [Math functions](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Math)
-   [Loops and iterations](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Loops_and_iteration)
-   [Money values in JavaScript](https://timleland.com/money-in-javascript/)

## Example projects

-   [Dollars to cents converter](https://github.com/LimonJuice322/Dollars-to-cents-converter)

### 8. 인출 체크포인트

- [ ] ‘Dollars To Cents — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Dollars To Cents — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Dollars To Cents — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/Dollars-To-Cents-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/Dollars-To-Cents-App.md

---

## Elevator — 설계 요구사항

- **ID**: `os.elevator-설계-요구사항-aqp0` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Elevator, Elevator

### 1. 한 줄 핵심 정의

It's tough to think of a world without elevators. Especially if you have to walk up and down 20 flights of stairs each day. But, if you think about it elevators were one of the original implementations of events and event handlers long before web applications came on the scene.

### 2. 왜 필요한가

‘Elevator — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/3-Advanced/Elevator-App.md` 원문 “Elevator”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Elevator

**Tier:** 3-Advanced

It's tough to think of a world without elevators. Especially if you have to
walk up and down 20 flights of stairs each day. But, if you think about it 
elevators were one of the original implementations of events and event handlers
long before web applications came on the scene.

The objective of the Elevator app is to simulate the operation of an elevator
and more importantly, how to handle the events generated when the buildings
occupants use it. This app simulates occupants calling for an elevator from
any floor and pressing the buttons inside the elevator to indicate the floor
they wish to go to. 

### Constraints

- You must implement a single event handler for the up and down buttons on
each floor. For example, if there are 4 floors a single event handler should
be implemented rather than 8 (two buttons per floor).
- Similarly, a single event handler should be implemented for all buttons on
the control panel in the elevator rather than a unique event handler for each
button.

## User Stories

-   [ ] User can see a cross section diagram of a building with four floors,
an elevator shaft, the elevator, and an up button on the first floor, up and 
down buttons on the second and third floors, and a down button on the fourth
floor.
-   [ ] User can see the elevator control panel with a button for each of the
floors to the side of the diagram.
-   [ ] User can click the up and down button on any floor to call the 
elevator.
-   [ ] User can expect that clicking the up and down buttons on any floor
to request the elevator will be queued and serviced in the sequence they were
clicked.
-   [ ] User can see the elevator move up and down the shaft to the floor it
was called to.
-   [ ] User can click the elevator control panel to select the floor it
should travel to.
-   [ ] User can expect the elevator to pause for 5 seconds waiting for a
floor button on the control panel to be clicked. If a floor button isn't
clicked within that time the elevator will process the next call request.
-   [ ] User can expect the elevator to return to the first floor when there
are no requests to process.

## Bonus features

-   [ ] User can see a warning sound if the number of elevator requests
exceeds the maximum number allowed. This limit is left to the developer.
-   [ ] User can hear a sound when the elevator arrives at a floor.
-   [ ] User can see an occupant randomly arrive at a floor to indicate when
the user should click the up or down elevator call button on that floor.
-   [ ] User can specify the time interval between new occupants arriving to
call an elevator.

## Useful links and resources

[First-in, first out queue (Wikipedia)](https://en.wikipedia.org/wiki/FIFO_(computing_and_electronics))

## Example projects

[Elevator](https://codepen.io/nibalAn/pen/prWdjq)

### 8. 인출 체크포인트

- [ ] ‘Elevator — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Elevator — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Elevator — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/3-Advanced/Elevator-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/3-Advanced/Elevator-App.md

---

## extern 与 extern "C"

- **ID**: `os.extern-extern-c-1xuu` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: ABI

### 1. 한 줄 핵심 정의

extern 是存储类说明符（storage-class-specifier），用于声明变量或函数具有外部链接，表示实体的定义可能在其他翻译单元中。 extern "C" 是链接指示（linkage directive），它指定函数或变量使用 C 语言链接（不影响编译规则）。 1. 禁止 C++ 名称修饰。确保符号名称与该平台下 C 编译器生成的名称一致，避免链接时因名称修饰导致的未定义符号错误，但不保证平台 ABI（应用二进制接口）一致性。 2. 实现 C/C++ 互操作。允许 C++ 函数被 C 代码调用（或反之）。

### 2. 왜 필요한가

‘extern 与 extern "C"’은(는) huihut/interview의 `docs/README.md` 원문 “➕ C/C++ > extern 与 extern "C"”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

* `extern` 是存储类说明符（storage-class-specifier），用于声明变量或函数具有外部链接，表示实体的定义可能在其他翻译单元中。
* `extern "C"` 是链接指示（linkage directive），它指定函数或变量使用 C 语言链接（不影响编译规则）。
    1. 禁止 C++ 名称修饰。确保符号名称与该平台下 C 编译器生成的名称一致，避免链接时因名称修饰导致的未定义符号错误，但不保证平台 ABI（应用二进制接口）一致性。
    2. 实现 C/C++ 互操作。允许 C++ 函数被 C 代码调用（或反之）。

`extern "C"` 使用

```cpp
#ifdef __cplusplus
extern "C" {
#endif

void *memset(void *, int, size_t);

#ifdef __cplusplus
}
#endif
```

### 5. 코드 예시

```cpp
#ifdef __cplusplus
extern "C" {
#endif

void *memset(void *, int, size_t);

#ifdef __cplusplus
}
#endif
```

### 8. 인출 체크포인트

- [ ] ‘extern 与 extern "C"’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘extern 与 extern "C"’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘extern 与 extern "C"’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L337` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L344` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## FlashCards — 설계 요구사항

- **ID**: `os.flashcards-설계-요구사항-1quo` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: FlashCards, FlashCards

### 1. 한 줄 핵심 정의

FlashCards are a time tested technique used by students to review and test their knowledge on a particular subject.

### 2. 왜 필요한가

‘FlashCards — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/FlashCards-App.md` 원문 “FlashCards”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# FlashCards

**Tier:** 2-Intermediate

FlashCards are a time tested technique used by students to review and test
their knowledge on a particular subject.

This app is based on a knowledge base of questions and answers about a
particular subject and randomly displays a card with the question and multiple
answers. The objective is for the user to select the correct answer(s).

## User Stories

-   [ ] User can see a single card, randomly picked from the "deck" displayed
        at any point in time
-   [ ] User can see a question on the card and a list of four possible answers,
        each of which is identified by a letter.
-   [ ] User can select an answer by clicking on it
-   [ ] User can see an error displayed when the wrong answer is selected
-   [ ] User can see a congratulations message when the correct answer is
        selected.
-   [ ] User can click a 'Next Question' button to display the next flash card.

### Additional Info for the Developer

-   For this app the knowledge base of questions and answers should be encoded in
    a JavaScript object.
-   The possible answers display on each card should be randomly chosen from
    other flashcards.

## Bonus features

-   [ ] User can click a 'Results' button to display the tallies of
        correct and incorrect answers.
-   [ ] User can click a 'Reset' button to reset the tallies of correct
        and incorrect answers.
-   [ ] User can click a 'Shuffle' button to re-randomize the "deck"
-   [ ] User can click a 'More Info' button to flip the flash card to see
        additional information. For example, detailed information about the subject
        of the question on the front of the card.

## Useful links and resources

The definitive source for HTML/CSS/Javascript is [MDN](https://developer.mozilla.org/en-US/)

Example Javascript questions and answers can be found at
[Brainscape](https://www.brainscape.com/subjects/javascript).

## Example projects

[Vintage Multiplication Flash Cards](https://codepen.io/NinoLopezTech/pen/vJBMpZ)

### 8. 인출 체크포인트

- [ ] ‘FlashCards — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘FlashCards — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘FlashCards — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/FlashCards-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/FlashCards-App.md

---

## Hello — 설계 요구사항

- **ID**: `os.hello-설계-요구사항-2pnn` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Hello, Hello

### 1. 한 줄 핵심 정의

It is a given that applications must provide users with the functionality necessary to accomplish some task or goal. The effectiveness of app functionality is the first determinate of how users perceive the apps they use. However, it is not the only thing that influences user satisfaction.

### 2. 왜 필요한가

‘Hello — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/Hello-App.md` 원문 “Hello”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Hello

**Tier:** 1-Beginner

It is a given that applications must provide users with the functionality
necessary to accomplish some task or goal. The effectiveness of app functionality
is the first determinate of how users perceive the apps they use. However, it
is not the only thing that influences user satisfaction.

The User Interface and User Experience (UI/UX) features developers build into
apps have at least an equal amount of influence on users perception of an app.
It may be an oversimplification, but UI/UX is largely (but not wholly)
concerned with an apps "form". Personalization is an aspect of UX that tailors
characteristics and actions to
the individual user. Personalizing app functionality in this manner works to
make the app easier and more pleasing to use.

The objective of the Hello app is to leverage geolocation to obtain the users
country so it can then generate a customized greeting in the users native
language.

### Constraints

-   Developers should use the [IP-API](http://ip-api.com/docs/api:json) service
    to obtain the users IP.
-   Developers should use the
    [Fourtonfish](https://www.fourtonfish.com/hellosalut/hello/) service to
    obtain the greeting in the users native language by passing the users IP.
-   Developers must use a HTML entities decoding to decode the hello message.

## User Stories

-   [ ] User can see a mock login panel containing a user name text input field,
        a password text input field, and 'Login' and 'Logout' buttons.
-   [ ] User can enter a mock login name into the User Name field.
-   [ ] User can enter a mock password into the Password field. Input should
        be masked so the user see's asterisks (`*`) for each character that is entered
        rather than the plaintext password.
-   [ ] User can click the 'Login' button to perform a mock login.
-   [ ] User can see a message if either or both of the input fields are empty
        and the border color of the field(s) in error should be changed to red.
-   [ ] User can see a login acknowledgement message in the format:
        `<hello-in-native-language> <user-name> you have successfully logged in!`
-   [ ] User can click the 'Logout' button to clear the text input fields and
        any previous messages.
-   [ ] User can see a new message when successfully logged out in the format:
        `Have a great day <user-name>!`

## Bonus features

-   [ ] User can see an additional text input field for a language code which
        will be used to override the IP obtained through geolocation. Hint:
        this is a great feature for testing your app.
-   [ ] User can see additional geolocation information after logging on that
        includes at least the local IP address, city, region, country name, zip code,
        longitude, latitude, and timezone.

## Useful links and resources

-   [Form Follows Function (Wikipedia)](https://en.wikipedia.org/wiki/Form_follows_function)
-   [Personalization (Wikipedia)](https://en.wikipedia.org/wiki/Personalization)
-   [Fourtonfish](https://www.fourtonfish.com/hellosalut/hello/)
-   [IP-API](http://ip-api.com/docs/api:json)

## Example projects

[Fourtonfish Hello World](https://fourtonfish.com/hellosalut/helloworld/)

### 8. 인출 체크포인트

- [ ] ‘Hello — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Hello — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Hello — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/Hello-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/Hello-App.md

---

## JSON2CSV — 설계 요구사항

- **ID**: `os.json2csv-설계-요구사항-1vix` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: JSON2CSV, JSON2CSV

### 1. 한 줄 핵심 정의

Developers and end users are both experts in their own domains and as such, each speaks using a domain-specific language and terminology. This also extends to the tools used to manipulate data. Developers have found JSON to be a universally accepted method for transferring data between applications. End Users, on the other hand, rely on spreadsheets to organize and analyze data.

### 2. 왜 필요한가

‘JSON2CSV — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/JSON2CSV-App.md` 원문 “JSON2CSV”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# JSON2CSV

**Tier:** 1-Beginner

Developers and end users are both experts in their own domains and as such, 
each speaks using a domain-specific language and terminology. This also extends
to the tools used to manipulate data. Developers have found JSON to be a
universally accepted method for transferring data between applications. End
Users, on the other hand, rely on spreadsheets to organize and analyze data.

The objective of JSON2CSV is to help bridge the gap between JSON and CSV by
converting JSON to CSV to make it easier to review data in a spreadsheet. It
allows the user to paste JSON into a text box to generate its equivalent CSV.

### Constraints ###

- You may not use any libraries or packages designed to perform this type of
conversion.
- If you choose to implement this in JavaScript don't use complicated looping
in your first implementation. Instead, use `Object.keys()` and `Object.values`
to generate CSV for the header and data rows.
- Nested JSON structures are not supported.

## User Stories

-   [ ] User can paste JSON syntax into a text box
-   [ ] User can click a 'Convert' button to validate the JSON text box and convert it to CSV
-   [ ] User can see the converted CSV in another text box
-   [ ] User can see an warning message if the JSON text box is empty or if it doesn't contain valid JSON
-   [ ] User can click a 'Clear' button to clear the contents of both the JSON and CSV text boxes.

## Bonus features

-   [ ] User can enter the path to the JSON file on the local file system in a text box
-   [ ] User can click a 'Open' button to load file containing the JSON into the text box
-   [ ] User can see a warning message if the JSON file is not found
-   [ ] User can enter the path the CSV file is to be saved to in a text box
-   [ ] User can click a 'Save' button to save the CSV file to the local file system
-   [ ] User can see a warning message if the CSV text box is empty or if the save operation failed.
-   [ ] User can convert CSV data to JSON. See [CSV2JSON](./CSV2JSON-App.md)

## Useful links and resources

- [Comma Separated Values (CSV)](https://en.wikipedia.org/wiki/Comma-separated_values)
- [JavaScript Object Notation (JSON)](https://www.json.org/)
- [MDN Javascript Object](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Object)
- [Saving a file with pure JS](https://codepen.io/davidelrizzo/pen/cxsGb)
- [Reading files in Javascript](https://codepen.io/jduprey/details/xbale)

## Example projects

Try to complete your JSON2CSV implementation before reviewing the example
project(s).

- [JSON to CSV Converter](https://codepen.io/JFarrow/pen/umjGF)
- [JSV Converter](https://gpaiva00.github.io/json-csv)

### 8. 인출 체크포인트

- [ ] ‘JSON2CSV — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘JSON2CSV — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘JSON2CSV — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/JSON2CSV-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/JSON2CSV-App.md

---

## Kudo's Slackbot — 설계 요구사항

- **ID**: `os.kudo-s-slackbot-설계-요구사항-1h04` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Kudo, Slackbot

### 1. 한 줄 핵심 정의

Have you ever recognized a team mate's contributions or assistance in a Slack channel only to find that it's lost after a few days? Let Kudo's come to the rescue.

### 2. 왜 필요한가

‘Kudo's Slackbot — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/3-Advanced/Kudos-Slackbot.md` 원문 “Kudo's Slackbot”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Kudo's Slackbot

**Tier:** 3-Advanced

Have you ever recognized a team mate's contributions or assistance in a Slack
channel only to find that it's lost after a few days? Let _*Kudo's*_ come to
the rescue.

Kudo's is a Slackbot that allows you to create a recognition of someone else's
efforts and to make it available through a simple Slack command.

## User Stories

-   [ ] User can create a kudu using the Slack command: `/kudo add <slack-id> <text>` where:

    -   `<slack-id>` defines the individual receiving the recognition
    -   `<text>` is your kudo for that person

-   [ ] User can modify a kudu using the Slack command: `/kudo replace <kudo-id> <text>` where:

    -   `<action>` is 'replace' or 'delete'
    -   `<kudo-id>` is the kudo identifier
    -   `<text>` is your kudo for that person

-   [ ] User can delete a kudu using the Slack command: `/kudo delete <kudo-id>`

-   [ ] User may display the most recent _n_ kudos using the Slack command: `/kudo list <n>` where `n` is an integer or `*` for all kudos

-   [ ] User may display all kudos for an individual with the Slack command: `/kudo user <slack-id>`

## Bonus features

-   [ ] User may list the individual having the most kudos, in descending order, user the Slack command: `/kudo top <n>` where `n` is an integer or `*` for all individuals who have received a kudo

## Useful links and resources

-   [Slack API](https://api.slack.com/)

## Example project

-   [Kudos Slackbot Example](https://cubic-quince.glitch.me/)
-

### 8. 인출 체크포인트

- [ ] ‘Kudo's Slackbot — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Kudo's Slackbot — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Kudo's Slackbot — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/3-Advanced/Kudos-Slackbot.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/3-Advanced/Kudos-Slackbot.md

---

## More Effective c++

- **ID**: `os.more-effective-c-111g` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: More Effective, Reference Counting

### 1. 한 줄 핵심 정의

1. 仔细区别 pointers 和 references（当你知道你需要指向某个东西，而且绝不会改变指向其他东西，或是当你实现一个操作符而其语法需求无法由 pointers 达成，你就应该选择 references；任何其他时候，请采用 pointers） 2. 最好使用 C++ 转型操作符（staticcast、constcast、dynamiccast、reinterpretcast） 3. 绝不要以多态（polymorphically）方式处理数组（多态（polymorphism）和指针算术不能混用；数组对象几乎总是会涉及指针的算术运算，所以数组和多态不要混用） 4. 非必要不提供 default constructor（避免对象中的字段被无意义地初始化） 5. 对定制的 “类型转换函数” 保持警觉（单自变量 constructors 可通过简易法（explicit 关键字）或代理类（proxy classes）来避免…

### 2. 왜 필요한가

‘More Effective c++’은(는) huihut/interview의 `docs/README.md` 원문 “⭐️ Effective > More Effective c++”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

1. 仔细区别 pointers 和 references（当你知道你需要指向某个东西，而且绝不会改变指向其他东西，或是当你实现一个操作符而其语法需求无法由 pointers 达成，你就应该选择 references；任何其他时候，请采用 pointers）
2. 最好使用 C++ 转型操作符（`static_cast`、`const_cast`、`dynamic_cast`、`reinterpret_cast`）
3. 绝不要以多态（polymorphically）方式处理数组（多态（polymorphism）和指针算术不能混用；数组对象几乎总是会涉及指针的算术运算，所以数组和多态不要混用）
4. 非必要不提供 default constructor（避免对象中的字段被无意义地初始化）
5. 对定制的 “类型转换函数” 保持警觉（单自变量 constructors 可通过简易法（explicit 关键字）或代理类（proxy classes）来避免编译器误用；隐式类型转换操作符可改为显式的 member function 来避免非预期行为）
6. 区别 increment/decrement 操作符的前置（prefix）和后置（postfix）形式（前置式累加后取出，返回一个 reference；后置式取出后累加，返回一个 const 对象；处理用户定制类型时，应该尽可能使用前置式 increment；后置式的实现应以其前置式兄弟为基础）
7. 千万不要重载 `&&`，`||` 和 `,` 操作符（`&&` 与 `||` 的重载会用 “函数调用语义” 取代 “骤死式语义”；`,` 的重载导致不能保证左侧表达式一定比右侧表达式更早被评估）
8. 了解各种不同意义的 new 和 delete（`new operator`、`operator new`、`placement new`、`operator new[]`；`delete operator`、`operator delete`、`destructor`、`operator delete[]`）
9. 利用 destructors 避免泄漏资源（在 destructors 释放资源可以避免异常时的资源泄漏）
10. 在 constructors 内阻止资源泄漏（由于 C++ 只会析构已构造完成的对象，因此在构造函数可以使用 try...catch 或者 auto_ptr（以及与之相似的 classes） 处理异常时资源泄露问题）
11. 禁止异常流出 destructors 之外（原因：一、避免 terminate 函数在 exception 传播过程的栈展开（stack-unwinding）机制种被调用；二、协助确保 destructors 完成其应该完成的所有事情）
12. 了解 “抛出一个 exception” 与 “传递一个参数” 或 “调用一个虚函数” 之间的差异（第一，exception objects 总是会被复制（by pointer 除外），如果以 by value 方式捕捉甚至被复制两次，而传递给函数参数的对象则不一定得复制；第二，“被抛出成为 exceptions” 的对象，其被允许的类型转换动作比 “被传递到函数去” 的对象少；第三，catch 子句以其 “出现于源代码的顺序” 被编译器检验对比，其中第一个匹配成功者便执行，而调用一个虚函数，被选中执行的是那个 “与对象类型最佳吻合” 的函数）
13. 以 by reference 方式捕获 exceptions（可避免对象删除问题、exception objects 的切割问题，可保留捕捉标准 exceptions 的能力，可约束 exception object 需要复制的次数）
14. 明智运用 exception specifications（exception specifications 对 “函数希望抛出什么样的 exceptions” 提供了卓越的说明；也有一些缺点，包括编译器只对它们做局部性检验而很容易不经意地违反，与可能会妨碍更上层的 exception 处理函数处理未预期的 exceptions）
15. 了解异常处理的成本（粗略估计，如果使用 try 语句块，代码大约整体膨胀 5%-10%，执行速度亦大约下降这个数；因此请将你对 try 语句块和 exception specifications 的使用限制于非用不可的地点，并且在真正异常的情况下才抛出 exceptions）
16. 谨记 80-20 法则（软件的整体性能几乎总是由其构成要素（代码）的一小部分决定的，可使用程序分析器（program profiler）识别出消耗资源的代码）
17. 考虑使用 lazy evaluation（缓式评估）（可应用于：Reference Counting（引用计数）来避免非必要的对象复制、区分 operator[] 的读和写动作来做不同的事情、Lazy Fetching（缓式取出）来避免非必要的数据库读取动作、Lazy Expression Evaluation（表达式缓评估）来避免非必要的数值计算动作）
18. 分期摊还预期的计算成本（当你必须支持某些运算而其结构几乎总是被需要，或其结果常常被多次需要的时候，over-eager evaluation（超急评估）可以改善程序效率）

### 8. 인출 체크포인트

- [ ] ‘More Effective c++’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘More Effective c++’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘More Effective c++’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L1304` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L1311` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## NASA Exoplanet Query — 설계 요구사항

- **ID**: `os.nasa-exoplanet-query-설계-요구사항-1lo4` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: NASA Exoplanet Query, NASA Exoplanet Query

### 1. 한 줄 핵심 정의

Since 1992 over 4,000 exoplanets have been discovered outside our solar system. The United States National Aeronautics and Space Administration (NASA) maintains a publicly accessible archive of the data collected on these in comma separated value (CSV) format.

### 2. 왜 필요한가

‘NASA Exoplanet Query — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/3-Advanced/NASA-Exoplanet-Query.md` 원문 “NASA Exoplanet Query”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# NASA Exoplanet Query

**Tier:** 3-Advanced

Since 1992 over 4,000 exoplanets have been discovered outside our solar
system. The United States National Aeronautics and Space Administration (NASA)
maintains a publicly accessible archive of the data collected on these in
comma separated value (CSV) format.

The objective of the NASA Exoplanet Query app is to make this data available 
for simple queries by its users. 

### Requirements & Constraints

- The Developer should implement a means of efficiently loading the exoplanet
CSV data obtained from NASA to minimize any delays when the application starts.
- Similarly, the Developer should utilize a data structure and search mechanism
that minimizes the time required to query the exoplanet data and display the
results.
- The Developer will need to review the Exoplanet Archive documentation to
understand the format of the data fields.

## User Stories

-   [ ] User can see an query input panel containing dropdowns allowing the
user to query on year of discovery, discovery method, host name, and discovery
facility.
-   [ ] User can also see 'Clear' and 'Search' buttons in the query input panel.
-   [ ] User can select a single value from any one or all of the query
dropdowns.
-   [ ] User can click the 'Search' button to search for exoplanets matching
all of the selected query values.
-   [ ] User can see an error message if the 'Search' button was clicked, but
no query values were selected.
-   [ ] User can see the matching exoplanet data displayed in tabular format 
in an results panel below the query panel. Only the queriable fields should
be displayed.
-   [ ] User can click the 'Clear' button to reset the query selections and
clear any data displayed in the results panel, if a search had been performed.

## Bonus features

-   [ ] User can see the host name as a hyperlink to NASA's Confirmed Planet
Overview Page for that planet
-   [ ] User can click on the host name to display the Confirmed Planet Overview
Page in a new browser tab. 
-   [ ] User can see icons (such as up and down symbols) in the column headers
-   [ ] User can click on the up symbol to sort the rows in the results panel
in ascending order on the values in that column.
-   [ ] User can click on the down symbol to sort the rows in the results panel
in descending order on the values in the column. 

## Useful links and resources

- [Big O Notation (Wikipedia)](https://en.wikipedia.org/wiki/Big_O_notation)
- [CSV2JSON](../1-Beginner/CSV2JSON-App.md)
- [Exoplanet (Wikipedia)](https://en.wikipedia.org/wiki/Exoplanet)
- [NASA Exoplanet Archive](https://exoplanetarchive.ipac.caltech.edu/cgi-bin/TblView/nph-tblView?app=ExoTbls&config=planets)

## Example projects

N/a

### 8. 인출 체크포인트

- [ ] ‘NASA Exoplanet Query — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘NASA Exoplanet Query — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘NASA Exoplanet Query — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/3-Advanced/NASA-Exoplanet-Query.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/3-Advanced/NASA-Exoplanet-Query.md

---

## Pearson Regression — 설계 요구사항

- **ID**: `os.pearson-regression-설계-요구사항-1kta` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Pearson Regression, Pearson Regression

### 1. 한 줄 핵심 정의

There are few, if any, applications that don't require some form of cross-disciplinary knowledge in order to implement useful functionality for a user. In the case of an app for the medical profession it might be domain expertise in biology or pharmacology. A paint manufacturer or a crop science business might rely on apps with an intimate knowledge of chemistry. And, a payroll application will certainly incorporate…

### 2. 왜 필요한가

‘Pearson Regression — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/Pearson-Regression-App.md` 원문 “Pearson Regression”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Pearson Regression

**Tier:** 1-Beginner

There are few, if any, applications that don't require some form of 
cross-disciplinary knowledge in order to implement useful functionality for
a user. In the case of an app for the medical profession it might be domain
expertise in biology or pharmacology. A paint manufacturer or a crop science
business might rely on apps with an intimate knowledge of chemistry. And, a 
payroll application will certainly incorporate HR and accounting concepts.

Regardless of the industry segment an app is developed for one cross domain
expertise in common with them all is mathematics. As an application developer
you don't have to be a mathematician, but it's useful to have an understanding
of how to apply mathematical concepts to the problems you are trying to solve.

The objective of this app is to apply the Pearson Correlation Coefficient
against two sets of data to provide the user with the degree to which they
may or may not be related. For example, given a set of temperatures and another
set of car prices this would let the user test whether or not they are related
(spoiler alert: they are unrelated!).

### Constraints

- The Developer must program all calculations without relying on a package.

## User Stories

-   [ ] User can see an input panel with two input fields allowing entry of `x` 
and `y` coordinates, and 'Add' and 'Calculate' buttons.
-   [ ] User can enter numbers into these boxes where `x` and `y` are observations
from the two data sets.
-   [ ] User can click the 'Add' button to add the `x` and `y` to a tabular
output area listing the pairs of observations.
-   [ ] User can see and error message if either of the two input fields are
empty or do not contain valid real numbers.
-   [ ] User can see the 'Calculate' button is disabled until errors have been
corrected.
-   [ ] User can click the 'Calculate' button to perform the regression analysis
and to display its results.
-   [ ] User can see results of the calculation which include:
    - Arithmetic means for both the `x` and `y` observations
    - Standard deviations for both the `x` and `y` observations
    - Pearson correlation coefficient with one of the following interpretations:
      - No correlation
      - Neutral
      - Some correlation

## Bonus features

-   [ ] User can see a scatter plot of the observations
-   [ ] User can upload observations from a file on the local machine.
-   [ ] User can see a regression line overlaying the scatter plot

## Useful links and resources

- [Pearson Correlation Coefficient (Wikipedia)](https://en.wikipedia.org/wiki/Pearson_correlation_coefficient)
- [Linear Regression](https://en.wikipedia.org/wiki/Linear_regression)
- [Pearson's Correlation Coefficient](http://www.code-in-javascript.com/pearsons-correlation-coefficient-in-javascript/)

## Example projects

[Correlation](https://memory.psych.mun.ca/tech/js/correlation.shtml)

### 8. 인출 체크포인트

- [ ] ‘Pearson Regression — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Pearson Regression — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Pearson Regression — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/Pearson-Regression-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/Pearson-Regression-App.md

---

## Product Landing Page — 설계 요구사항

- **ID**: `os.product-landing-page-설계-요구사항-tsqg` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Product Landing Page, Product Landing Page

### 1. 한 줄 핵심 정의

Whenever you have a product (or a service) that you want to sell, you'll want to have a website that will promote that product in the best way possible. You need to make sure that the information on the page is relevant, simple to understand and highlights all the awesome features of the product in order to higher the conversion rate.

### 2. 왜 필요한가

‘Product Landing Page — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/Product-Landing-Page.md` 원문 “Product Landing Page”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Product Landing Page

**Tier:** 1-Beginner

Whenever you have a product (or a service) that you want to sell, you'll want to have a website that will promote that product in the best way possible. You need to make sure that the information on the page is relevant, simple to understand and highlights all the awesome features of the product in order to higher the conversion rate.

Conversion rate - the % of the visitors which purchase the product or service.

When you have completed this app and the bonus features try leveling up your
skills by expanding it to incorporate the features specified in the
[Simple Online Store](../2-Intermediate/Simple-Online-Store.md).

## User Stories

These will cover the visual part of the project.

-   [ ] User can see on the page one or more images with the product
-   [ ] User can see a list with all the features of the product
-   [ ] User can see how this product will improve the buyers life. Why should he buy it?
-   [ ] User can see a contact section (a text with the email)

## Bonus features

These will cover the functional part of the project.

-   [ ] User can see a FAQ section
-   [ ] User can contact the staff members via a contact form
-   [ ] User can sign up to receive notifications about the product
-   [ ] User can purchase the product

## Useful links and resources

There are plenty of Product Landing Pages out there. You can use [Dribbble](www.dribbble.com) and [Behance](www.behance.net) for inspiration.

## Example projects

-   [Netlify](https://www.netlify.com/)
-   [Product Landing Page - Codepen](https://codepen.io/l4ci/pen/LoGjk)

### 8. 인출 체크포인트

- [ ] ‘Product Landing Page — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Product Landing Page — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Product Landing Page — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/Product-Landing-Page.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/Product-Landing-Page.md

---

## Quiz App — 설계 요구사항

- **ID**: `os.quiz-app-설계-요구사항-1vmv` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Quiz App, Quiz App

### 1. 한 줄 핵심 정의

Practice and test your knowledge by answering questions in a quiz application.

### 2. 왜 필요한가

‘Quiz App — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/Quiz-App.md` 원문 “Quiz App”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Quiz App

**Tier:** 1-Beginner

Practice and test your knowledge by answering questions in a quiz application.

As a developer you can create a quiz application for testing coding skills of other developers. (HTML, CSS, JavaScript, Python, PHP, etc...)

## User Stories

-   [ ] User can start the quiz by pressing a `button`
-   [ ] User can see a question with 4 possible answers
-   [ ] After selecting an answer, display the next question to the User. Do this until the quiz is finished
-   [ ] At the end, the User can see the following statistics
    -   Time it took to finish the quiz
    -   How many correct answers did he get
    -   A message showing if he `passed` or `failed` the quiz

## Bonus features

-   [ ] User can share the result of a quiz on social media
-   [ ] Add multiple quizzes to the application. User can select which one to take
-   [ ] User can create an account and have all the scores saved in his dashboard. User can complete a quiz multiple times

## Useful links and resources

-   [Open Trivia Database](https://opentdb.com/api_config.php)

## Example projects

-   [Quiz app built with React](http://tranquil-beyond-43849.herokuapp.com/) (wait for it to load as it is hosted on Heroku)
-   [Quiz app interface](https://codepen.io/FlorinPop17/full/qqYNgW)
-   [Quiz Progressive Web App built with React](https://github.com/SafdarJamal/quiz-app)

### 8. 인출 체크포인트

- [ ] ‘Quiz App — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Quiz App — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Quiz App — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/Quiz-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/Quiz-App.md

---

## Shuffle Card Deck — 설계 요구사항

- **ID**: `os.shuffle-card-deck-설계-요구사항-1wj9` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Shuffle Card Deck, Shuffle Card Deck

### 1. 한 줄 핵심 정의

As a Web Developer you'll be asked to come up with innovative applications that solve real world problems for real people. But something you'll quickly learn is that no matter how many wonderful features you pack into an app users won't use it if it isn't performant. In other words, there is a direct link between how an app performs and whether users perceive it as usable.

### 2. 왜 필요한가

‘Shuffle Card Deck — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/3-Advanced/Shuffle-Deck-App.md` 원문 “Shuffle Card Deck”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Shuffle Card Deck

**Tier:** 3-Advanced

As a Web Developer you'll be asked to come up with innovative applications that
solve real world problems for real people. But something you'll quickly learn
is that no matter how many wonderful features you pack into an app users won't
use it if it isn't performant. In other words, there is a direct link between
how an app performs and whether users perceive it as usable.

The objective of the Shuffle Card Deck app is to find the fastest technique for
shuffling a deck of cards you can use in game apps you create. But, more
important it will provide you with experience at measuring and evaluating app
performance.

Your task is to implement the performance evaluation algorithm, the Xorshift
pseudorandom number generator, as well as the WELL512a.c algorithm if you 
choose to attempt the bonus feature.

## User Stories

-   [ ] User can see a panel containing a text box the user can enter the 
number of rounds into, three output text boxes to contain the starting time,
ending time, and total time of the test, and two buttons - 'JS Random',
'Xorshift'.
-   [ ] User can enter a number from 1 to 10,000 to specify the number of
times (or rounds) the selected random number is to be executed.
-   [ ] User can click one of the three buttons to start the evaluation of the
selected random number algorithm. The random number algorithm will be executed
for the number of rounds entered by the user above.
-   [ ] User can see a warning message if number of rounds has not been entered,
if it is not within the range 1 to 10,000, or if it is not a valid integer.
-   [ ] User can see a tabular output area where the results of each algorithm
are displayed - algorithm name, time started, time ended, and total time.
-   [ ] User can see a warning dialog with a 'Cancel' and a 'OK' button if the
number of rounds is changed before all three tests have been run. 
-   [ ] User can click the 'Cancel' button in the warning dialog to dismiss
the dialog with no changes.
-   [ ] User can click the 'OK' button in the warning dialog to clear the
output area and close the warning dialog.
 
## Bonus features

-   [ ] User can see a third algorithm button - 'WELL512a.c'.
-   [ ] Developer should review the output and determine why the fastest
algorithm is faster than the slowest algorithm. 

## Useful links and resources

- [Random Number Generation (Wikipedia)](https://en.wikipedia.org/wiki/Random_number_generation)
- [Math.random (MDN)](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Math/random)
- [Xorshift (Wikipedia)](https://en.wikipedia.org/wiki/Xorshift)
- [WELL512a.c](http://www.iro.umontreal.ca/~panneton/well/WELL512a.c)
- [console.time (MDN)](https://developer.mozilla.org/en-US/docs/Web/API/Console/time)
- [Using the Chrome DevTools Audit Feature to Measure and Optimize Performance (Part 1)](https://medium.com/chingu/using-the-chrome-devtools-audit-feature-to-measure-and-optimize-performance-part-1-868a20bbfde8)
- [Using the Chrome DevTools Audit Feature to Measure and Optimize Performance (Part 2)](https://medium.com/chingu/using-the-chrome-devtools-audit-feature-to-measure-and-optimize-performance-part-2-af4a78bc6cf0)

## Example projects

Add one or more examples of projects that have similar functionalities to this application. This will act as a guide for the developer.

### 8. 인출 체크포인트

- [ ] ‘Shuffle Card Deck — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Shuffle Card Deck — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Shuffle Card Deck — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/3-Advanced/Shuffle-Deck-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/3-Advanced/Shuffle-Deck-App.md

---

## Simple Online Store — 설계 요구사항

- **ID**: `os.simple-online-store-설계-요구사항-tsbj` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Simple Online Store, Simple Online Store

### 1. 한 줄 핵심 정의

In the Product Landing Page project you implemented a landing page to provide your users with information about a product and to hopefully increase your sites conversion rate.

### 2. 왜 필요한가

‘Simple Online Store — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/Simple-Online-Store.md` 원문 “Simple Online Store”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Simple Online Store

**Tier:** 2-Intermediate

In the [Product Landing Page](../1-Beginner/Product-Landing-Page.md) project you implemented
a landing page to provide your users with information about a product and to
hopefully increase your sites conversion rate.

The goal of the Simple Online Store is to give your users the capability of 
selecting a product to purchase, viewing purchase information, adding it to
an online shopping cart, and finally, actually purchasing the products in the
shopping cart.

### Constraints

- Starting out you may implement your product inventory as an array of 
Javascript objects if you are developing in Javascript. For other languages
feel free to choose the in memory solution of your choice.

## User Stories

-   [ ] User can click on a `View Products` button on the Landing Page to 
display the Products Page.
-   [ ] User can see a card on the Products Page for each
Product showing the product thumbnail, name, price, a short description,
and a `Select` button.
-   [ ] User can see a Product Details page displayed when the `Select` button
is clicked showing the same information from the product card, but also a 
unique product id, a long description, `Add to Cart` button, and a 
`See More Products` button.
-   [ ] User can see a confirmation message when the product is added to the
shopping cart.
-   [ ] User can click on the `See More Products` page to return to the 
Products Page. 
-   [ ] User can see a `Shopping Cart` button on both the Landing
Page or the Products Page. Hint:  a top bar might be a good common location
for this button.
-   [ ] User can click on the `Shopping Cart` button to display the Shopping
Cart page containing the product id, name, price, and quantity
ordered input box for each product previously added to the Shopping Cart.
-   [ ] User can see a total purchase amount on the Shopping Card that is
calculated as the sum of the quantities multiplied by the unit price for each
product ordered.
-   [ ] User can adjust the quantity ordered for any product to adjust the
total purchase amount. 
-   [ ] User can click a `Place Order` button on the Shopping Cart Page to 
complete the order. User will see a confirmation number when the order has been
placed.
-   [ ] User can click a `Cancel Order` button on the Shopping Cart Page to 
cancel the order. User will see the product quantities and the total purchase
amount reset to zero.
-   [ ] User can click a `See More Products` button on the Shopping Cart Page
to return to the Products Page. If the order hasn't been placed yet this will
not clear the products that have already been added to the Products Page.

## Bonus features

-   [ ] User can see an error message if the quantity ordered exceeds the 
"on hand" quantity of the product.
-   [ ] User can specify a bill to and ship to address when the order is
placed from the Shopping Cart Page
-   [ ] User can see shipping charges added to the total purchase amount
-   [ ] User can see sales taxes added to the total purchase amount
-   [ ] Developer will implement the product inventory in an external file or
a database.

## Useful links and resources

There are plenty of eCommerce Site Pages out there. You can use [Dribbble](https://www.dribbble.com) and [Behance](https://www.behance.net) for inspiration.

## Example projects

-   [eCommerce Animations](https://codepen.io/RSH87/pen/RagqEv)

### 8. 인출 체크포인트

- [ ] ‘Simple Online Store — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Simple Online Store — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Simple Online Store — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/Simple-Online-Store.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/Simple-Online-Store.md

---

## Slack Archiver — 설계 요구사항

- **ID**: `os.slack-archiver-설계-요구사항-5888` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Slack Archiver, Slack Archiver

### 1. 한 줄 핵심 정의

Slack is a tool many teams rely on for collaboration not only between developers, but also between developers and their users. It's especially attractive to Open Source Software (OSS) teams since it supports a highly functional free tier.

### 2. 왜 필요한가

‘Slack Archiver — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/3-Advanced/Slack-Archiver.md` 원문 “Slack Archiver”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Slack Archiver

**Tier:** 3-Advanced

Slack is a tool many teams rely on for collaboration not only between
developers, but also between developers and their users. It's especially
attractive to Open Source Software (OSS) teams since it supports a highly
functional free tier.

One problem is the free tier is limited to a maximum of 10K messages. When
this limit is reached older messages become unavailable since they are
purged. This is very impactful to active Slack teams and communities since
older messages quite often hold a great deal of "institutional knowledge"
that's lost when the message limit is reached.

The Slack Archiver seeks to remedy this situation by extracting the history
for specific channels to an database or file. Messages could be extracted up to
the maximum allowed limit of 50 messages per minute for the `channels.history`
API method. At this rate (tier 4) 86.4K messages could be theoretically
retrieved per day.

Implementers are cautioned that further research will be required to
determine the best extraction method to use prior to attempting any
development of this application.

## User Stories

-   [ ] Allow the user to specify the channels to be archived. This includes both adding and removing channels from the list
-   [ ] Only the owners of the Slack Team should be allowed to archive messages
-   [ ] For each channel to be archived periodically extract messages starting from the last message retrieved in the last extract and write them to a database
-   [ ] Allow the user to copy and extracted channel to a file
-   [ ] Archiving should be an automatic process. Unlike a Slack 'bot, no manual intervention should be required to start or stop and archive operation

## Bonus features

-   [ ] Implement an API that allows an application to extract archived messages from the archive database

## Useful links and resources

Details of the Slack API can be found [here](https://api.slack.com/).

## Example projects

For an example of a commercial archiving application for Slack see
[Chronicle](https://chingu-prework.slack.com/apps/A47KWM6Q4-chronicle)

### 8. 인출 체크포인트

- [ ] ‘Slack Archiver — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Slack Archiver — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Slack Archiver — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/3-Advanced/Slack-Archiver.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/3-Advanced/Slack-Archiver.md

---

## Sports Bracket Generator — 설계 요구사항

- **ID**: `os.sports-bracket-generator-설계-요구사항-v8yu` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Sports Bracket Generator, Sports Bracket Generator

### 1. 한 줄 핵심 정의

Whether your main sport is soccer, baseball, cricket, or competitive Esports following the progress of your favorite team during tournaments is an activity enjoyed by many.

### 2. 왜 필요한가

‘Sports Bracket Generator — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/Sports-Bracket-Generator.md` 원문 “Sports Bracket Generator”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Sports Bracket Generator

**Tier:** 2-Intermediate

Whether your main sport is soccer, baseball, cricket, or competitive
Esports following the progress of your favorite team during tournaments is an
activity enjoyed by many. 

Tracking team progress is traditionally done using a horizontal tree diagram
showing all of the initial matches on the lefthand side. At the end of each
match the winner advances to the next round in the tournament along with the
winner of the adjacent match. Columns in the diagram are used to represent 
each round and contain one-half of the teams in the adjacent column on the left
and twice as many teams as the adjacent column to the right. The number of 
teams in each column decreases from left to right until the last round
(column) contains the final winner in the tournament.

The SportsBracket Generator automates the process of creating this type of chart by 
drawing it in a browser window to relieve the user from having to draw it by
hand.

## User Stories

-   [ ] User can enter the name of the tournament
-   [ ] User can enter the starting and ending dates of the tournament
-   [ ] User can enter the number of teams competing in the tournament
-   [ ] User can see a warning if either the starting or ending date is 
invalid
-   [ ] User can see a warning if an odd number of competing teams is entered

## Bonus features

-   [ ] User can enter the competing team names for each match
-   [ ] User can enter the date for each match
-   [ ] User can enter the final score for each match
-   [ ] User can expect that this data will persist across sessions

## Useful links and resources

- [Bracket (tournament)](https://en.wikipedia.org/wiki/Bracket_(tournament))

## Example projects

- [Pure CSS & DOM Sports Bracket](https://codepen.io/cbleslie/pen/ZOLLXg)
- [Responsive Sports Bracket](https://codepen.io/MrCaseiro/pen/bxJpwV)

### 8. 인출 체크포인트

- [ ] ‘Sports Bracket Generator — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Sports Bracket Generator — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Sports Bracket Generator — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/Sports-Bracket-Generator.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/Sports-Bracket-Generator.md

---

## STL — map

- **ID**: `os.stl-map-19fu` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: STL, Key

### 1. 한 줄 핵심 정의

map 是关联容器，按照特定顺序存储由 key value (键值) 和 mapped value (映射值) 组合形成的元素。

### 2. 왜 필요한가

‘STL — map’은(는) huihut/interview의 `STL/STL.md` 원문 “STL > 容器（containers） > map”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

map 是关联容器，按照特定顺序存储由 key value (键值) 和 mapped value (映射值) 组合形成的元素。

在映射中，键值通常用于对元素进行排序和唯一标识，而映射的值存储与此键关联的内容。该类型的键和映射的值可能不同，并且在部件类型被分组在一起VALUE_TYPE，这是一种对类型结合两种：
 
```cpp
typedef pair<const Key, T> value_type;
```

在内部，映射中的元素总是按照由其内部比较对象（比较类型）指示的特定的严格弱排序标准按键排序。映射容器通常比unordered_map容器慢，以通过它们的键来访问各个元素，但是它们允许基于它们的顺序对子集进行直接迭代。 在该映射值地图可以直接通过使用其相应的键来访问括号运算符（（操作符[] ）。 映射通常如实施

```cpp
template < class Key,                                     // map::key_type
           class T,                                       // map::mapped_type
           class Compare = less<Key>,                     // map::key_compare
           class Alloc = allocator<pair<const Key,T> >    // map::allocator_type
           > class map;
```

### 5. 코드 예시

```cpp
typedef pair<const Key, T> value_type;
```

### 8. 인출 체크포인트

- [ ] ‘STL — map’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘STL — map’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘STL — map’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/STL/STL.md#L2454` — https://github.com/huihut/interview/blob/HEAD/STL/STL.md

---

## STL 容器

- **ID**: `os.stl-xqcg` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: STL, STL#array

### 1. 한 줄 핵심 정의

容器 | 底层数据结构 | 时间复杂度 | 有无序 | 可不可重复 | 其他 |---|---|---|---|--- array|数组|随机读改 O(1)|无序|可重复|支持随机访问 vector|数组|随机读改、尾部插入、尾部删除 O(1) 头部插入、头部删除 O(n)|无序|可重复|支持随机访问 deque|双端队列|头尾插入、头尾删除 O(1)|无序|可重复|一个中央控制器 + 多个缓冲区，支持首尾快速增删，支持随机访问 forwardlist|单向链表|插入、删除 O(1)|无序|可重复|不支持随机访问 list|双向链表|插入、删除 O(1)|无序|可重复|不支持随机访问 stack|deque / list|顶部插入、顶部删除 O(1)|无序|可重复|默认 deque，也可用 list 或 vector（只需支持 pushback、popback、back） queue|deque / list|尾部插入、头部删…

### 2. 왜 필요한가

‘STL 容器’은(는) huihut/interview의 `docs/README.md` 원문 “📦 STL > STL 容器”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

容器 | 底层数据结构 | 时间复杂度 | 有无序 | 可不可重复 | 其他
---|---|---|---|---|---
[array](https://github.com/huihut/interview/tree/master/STL#array)|数组|随机读改 O(1)|无序|可重复|支持随机访问
[vector](https://github.com/huihut/interview/tree/master/STL#vector)|数组|随机读改、尾部插入、尾部删除 O(1)<br/>头部插入、头部删除 O(n)|无序|可重复|支持随机访问
[deque](https://github.com/huihut/interview/tree/master/STL#deque)|双端队列|头尾插入、头尾删除 O(1)|无序|可重复|一个中央控制器 + 多个缓冲区，支持首尾快速增删，支持随机访问
[forward_list](https://github.com/huihut/interview/tree/master/STL#forward_list)|单向链表|插入、删除 O(1)|无序|可重复|不支持随机访问
[list](https://github.com/huihut/interview/tree/master/STL#list)|双向链表|插入、删除 O(1)|无序|可重复|不支持随机访问
[stack](https://github.com/huihut/interview/tree/master/STL#stack)|deque / list|顶部插入、顶部删除 O(1)|无序|可重复|默认 deque，也可用 list 或 vector（只需支持 push_back、pop_back、back）
[queue](https://github.com/huihut/interview/tree/master/STL#queue)|deque / list|尾部插入、头部删除 O(1)|无序|可重复|默认 deque，也可用 list；不能用 vector，因为 vector 没有高效的 pop_front（删除队头元素为 O(n)）
[priority_queue](https://github.com/huihut/interview/tree/master/STL#priority_queue)|vector + max-heap|插入、删除 O(log<sub>2</sub>n)|有序|可重复|vector容器+heap处理规则
[set](https://github.com/huihut/interview/tree/master/STL#set)|红黑树|插入、删除、查找 O(log<sub>2</sub>n)|有序|不可重复|
[multiset](https://github.com/huihut/interview/tree/master/STL#multiset)|红黑树|插入、删除、查找 O(log<sub>2</sub>n)|有序|可重复|
[map](https://github.com/huihut/interview/tree/master/STL#map)|红黑树|插入、删除、查找 O(log<sub>2</sub>n)|有序|不可重复|
[multimap](https://github.com/huihut/interview/tree/master/STL#multimap)|红黑树|插入、删除、查找 O(log<sub>2</sub>n)|有序|可重复|
[unordered_set](https://github.com/huihut/interview/tree/master/STL#unordered_set)|哈希表|插入、删除、查找 O(1) 最差 O(n)|无序|不可重复|
[unordered_multiset](https://github.com/huihut/interview/tree/master/STL#unordered_multiset)|哈希表|插入、删除、查找 O(1) 最差 O(n)|无序|可重复|
[unordered_map](https://github.com/huihut/interview/tree/master/STL#unordered_map)|哈希表|插入、删除、查找 O(1) 最差 O(n)|无序|不可重复|
[unordered_multimap](https://github.com/huihut/interview/tree/master/STL#unordered_multimap)|哈希表|插入、删除、查找 O(1) 最差 O(n)|无序|可重复|

### 8. 인출 체크포인트

- [ ] ‘STL 容器’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘STL 容器’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘STL 容器’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L1343` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L1350` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## StringArt — 설계 요구사항

- **ID**: `os.stringart-설계-요구사항-1d6n` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: StringArt, StringArt

### 1. 한 줄 핵심 정의

The purpose of String Art is to provide the developer with practice creating a simple animated graphic, using geometry in the animation algorithm, and creating something that's visually pleasant to watch.

### 2. 왜 필요한가

‘StringArt — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/String-Art.md` 원문 “StringArt”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# StringArt

**Tier:** 2-Intermediate

The purpose of String Art is to provide the developer with practice creating a
simple animated graphic, using geometry in the animation algorithm, and
creating something that's visually pleasant to watch.

String Art draws a single multicolored line which smoothly moves until one
end touches a side of the enclosing window. At the point it touches a "bounce"
effect is applied to change it's direction.

A ripple effect is created by only retaining 10-20 images of the line as it
moves. Older images are progressively faded until they disappear.

Animation libraries are not allowed. Use only Vanilla HTML/CSS/JavaScript.

## User Stories

-   [ ] Start by drawing a multicolored line at a random position within the boundary of it's enclosing window
-   [ ] Each 20ms draw a new copy of the line at a new position based on a trajectory - the incremental distance from the previous line based on the endpoints
-   [ ] When either endpoint of the line touches the boundary of the enclosing window change it's direction and randomly alter its angle
-   [ ] Progressively fade the intensity of old lines so that only the most recent 10-20 lines are visible to create the sense of movement or "ripple"

## Bonus features

-   [ ] User can specify the length of the line and it's velocity
-   [ ] User can specify the multiple lines within the window, all moving along different trajectories and velocities

## Useful links and resources

-   [Using Multistep Animations & Transitions](https://css-tricks.com/using-multi-step-animations-transitions/)
-   [Animation Basics](https://www.khanacademy.org/computing/computer-programming/programming/animation-basics/a/what-are-animations)

## Example projects

This project is very close, but has a small enclosing window and is monochromatic.
[Daniel Cortes](https://codepen.io/dgca/pen/dpxreO)

### 8. 인출 체크포인트

- [ ] ‘StringArt — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘StringArt — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘StringArt — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/String-Art.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/String-Art.md

---

## union 联合

- **ID**: `os.union-168d` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: UnionTest, UnionTest

### 1. 한 줄 핵심 정의

联合（union）是一种节省空间的特殊的类，一个 union 可以有多个数据成员，但是在任意时刻只有一个数据成员可以有值。当某个成员被赋值后其他成员变为未定义状态。联合有如下特点：

### 2. 왜 필요한가

‘union 联合’은(는) huihut/interview의 `docs/README.md` 원문 “➕ C/C++ > union 联合”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

联合（union）是一种节省空间的特殊的类，一个 union 可以有多个数据成员，但是在任意时刻只有一个数据成员可以有值。当某个成员被赋值后其他成员变为未定义状态。联合有如下特点：

* 默认访问控制符为 public
* 可以含有构造函数、析构函数
* 不能含有引用类型的成员
* 不能继承自其他类，不能作为基类
* 不能含有虚函数
* 匿名 union 在定义所在作用域可直接访问 union 成员
* 匿名 union 不能包含 protected 成员或 private 成员
* 全局匿名联合必须是静态（static）的

union 使用

```cpp
#include<iostream>

union UnionTest {
    UnionTest() : i(10) {};
    int i;
    double d;
};

static union {
    int i;
    double d;
};

int main() {
    UnionTest u;

    union {
        int i;
        double d;
    };

    std::cout << u.i << std::endl;  // 输出 UnionTest 联合的 10

    ::i = 20;
    std::cout << ::i << std::endl;  // 输出全局静态匿名联合的 20

    i = 30;
    std::cout << i << std::endl;    // 输出局部匿名联合的 30

    return 0;
}
```

### 5. 코드 예시

```cpp
#include<iostream>

union UnionTest {
    UnionTest() : i(10) {};
    int i;
    double d;
};

static union {
    int i;
    double d;
};

int main() {
    UnionTest u;

    union {
        int i;
        double d;
    };

    std::cout << u.i << std::endl;  // 输出 UnionTest 联合的 10

    ::i = 20;
    std::cout << ::i << std::endl;  // 输出全局静态匿名联合的 20

    i = 30;
    std::cout << i << std::endl;    // 输出局部匿名联合的 30

    return 0;
}
```

### 8. 인출 체크포인트

- [ ] ‘union 联合’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘union 联合’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘union 联合’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L429` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L436` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## vector

- **ID**: `os.vector-13tr` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: vector

### 1. 한 줄 핵심 정의

方法|含义 |--- vector|构造函数 vector|析构函数，销毁容器对象 operator=|将新内容分配给容器，替换其当前内容，并相应地修改其大小 begin|返回指向容器中第一个元素的迭代器 end|返回指向容器中最后一个元素之后的理论元素的迭代器 rbegin|返回指向容器中最后一个元素的反向迭代器 rend|返回一个反向迭代器，指向中第一个元素之前的理论元素 cbegin|返回指向容器中第一个元素的常量迭代器（constiterator） cend|返回指向容器中最后一个元素之后的理论元素的常量迭代器（constiterator） crbegin|返回指向容器中最后一个元素的常量反向迭代器（constreverseiterator） crend|返回指向容器中第一个元素之前的理论元素的常量反向迭代器（constreverseiterator） size|返回容器中元素的数量 maxsize|返回容器可容纳的最…

### 2. 왜 필요한가

‘vector’은(는) huihut/interview의 `STL/README.md` 원문 “容器（containers） > vector”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

vector 是表示可以改变大小的数组的序列容器。

方法|含义
---|---
vector|构造函数
~vector|析构函数，销毁容器对象
operator=|将新内容分配给容器，替换其当前内容，并相应地修改其大小
begin|返回指向容器中第一个元素的迭代器
end|返回指向容器中最后一个元素之后的理论元素的迭代器
rbegin|返回指向容器中最后一个元素的反向迭代器
rend|返回一个反向迭代器，指向中第一个元素之前的理论元素
cbegin|返回指向容器中第一个元素的常量迭代器（const_iterator）
cend|返回指向容器中最后一个元素之后的理论元素的常量迭代器（const_iterator）
crbegin|返回指向容器中最后一个元素的常量反向迭代器（const_reverse_iterator）
crend|返回指向容器中第一个元素之前的理论元素的常量反向迭代器（const_reverse_iterator）
size|返回容器中元素的数量
max_size|返回容器可容纳的最大元素数
resize|调整容器的大小，使其包含 n（参数）个元素
capacity|返回当前为 vector 分配的存储空间（容量）的大小
empty|返回 vector 是否为空
reserve|请求 vector 容量至少足以包含 n（参数）个元素
shrink_to_fit|要求容器减小其 capacity（容量）以适应其 size（元素数量）
operator[]|返回容器中第 n（参数）个位置的元素的引用
at|返回容器中第 n（参数）个位置的元素的引用
front|返回对容器中第一个元素的引用
back|返回对容器中最后一个元素的引用
data|返回指向容器中第一个元素的指针
assign|将新内容分配给 vector，替换其当前内容，并相应地修改其 size
push_back|在容器的最后一个元素之后添加一个新元素
pop_back|删除容器中的最后一个元素，有效地将容器 size 减少一个
insert|通过在指定位置的元素之前插入新元素来扩展该容器，通过插入元素的数量有效地增加容器大小
erase|从 vector 中删除单个元素（`position`）或一系列元素（`[first，last)`），这有效地减少了被去除的元素的数量，从而破坏了容器的大小
swap|通过 x（参数）的内容交换容器的内容，x 是另一个类型相同、size 可能不同的 vector 对象
clear|从 vector 中删除所有的元素（被销毁），留下 size 为 0 的容器
emplace|通过在 position（参数）位置处插入新元素 args（参数）来扩展容器
emplace_back|在 vector 的末尾插入一个新的元素，紧跟在当前的最后一个元素之后
get_allocator|返回与vector关联的分配器对象的副本
swap(vector)|容器 x（参数）的内容与容器 y（参数）的内容交换。两个容器对象都必须是相同的类型（相同的模板参数），尽管大小可能不同
relational operators (vector)|形如 `vectorA > vectorB`；依此比较每个元素的大小关系

> 보강 출처: huihut/interview/STL/STL.md

vector是表示可以改变大小的数组的序列容器。

就像数组一样，vector为它们的元素使用连续的存储位置，这意味着它们的元素也可以使用到其元素的常规指针上的偏移来访问，而且和数组一样高效。但是与数组不同的是，它们的大小可以动态地改变，它们的存储由容器自动处理。

在内部，vector使用一个动态分配的数组来存储它们的元素。这个数组可能需要重新分配，以便在插入新元素时增加大小，这意味着分配一个新数组并将所有元素移动到其中。就处理时间而言，这是一个相对昂贵的任务，因此每次将元素添加到容器时矢量都不会重新分配。

相反，vector容器可以分配一些额外的存储以适应可能的增长，并且因此容器可以具有比严格需要包含其元素（即，其大小）的存储更大的实际容量。库可以实现不同的策略的增长到内存使用和重新分配之间的平衡，但在任何情况下，再分配应仅在对数生长的间隔发生尺寸，使得在所述载体的末端各个元件的插入可以与提供分期常量时间复杂性。

因此，与数组相比，载体消耗更多的内存来交换管理存储和以有效方式动态增长的能力。

与其他动态序列容器（deques，lists和 forward\_lists ）相比，vector非常有效地访问其元素（就像数组一样），并相对有效地从元素末尾添加或移除元素。对于涉及插入或移除除了结尾之外的位置的元素的操作，它们执行比其他位置更差的操作，并且具有比列表和 forward\_lists 更不一致的迭代器和引用。

针对 vector 的各种常见操作的复杂度（效率）如下： 
* 随机访问 - 常数 O(1) 
* 在尾部增删元素 - 平摊（amortized）常数 O(1) 
* 增删元素 - 至 vector 尾部的线性距离 O(n)

```cpp
template < class T, class Alloc = allocator<T> > class vector;
```

### 5. 코드 예시

```cpp
template < class T, class Alloc = allocator<T> > class vector;
```

### 8. 인출 체크포인트

- [ ] ‘vector’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘vector’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘vector’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/STL/README.md#L32` — https://github.com/huihut/interview/blob/HEAD/STL/README.md
- `huihut/interview/STL/STL.md#L672` — https://github.com/huihut/interview/blob/HEAD/STL/STL.md

---

## volatile

- **ID**: `os.volatile-15b3` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: CPU

### 1. 한 줄 핵심 정의

volatile 关键字是一种类型修饰符，用它声明的类型变量表示可以被某些编译器未知的因素（操作系统、硬件、其它线程等）更改。所以使用 volatile 告诉编译器不应对这样的对象进行优化。 volatile 关键字声明的变量，每次访问时都必须从内存中取出值（没有被 volatile 修饰的变量，可能由于编译器的优化，从 CPU 寄存器中取值） const 可以是 volatile （如只读的状态寄存器） 指针可以是 volatile

### 2. 왜 필요한가

‘volatile’은(는) huihut/interview의 `docs/README.md` 원문 “➕ C/C++ > volatile”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

```cpp
volatile int i = 10; 
```

* volatile 关键字是一种类型修饰符，用它声明的类型变量表示可以被某些编译器未知的因素（操作系统、硬件、其它线程等）更改。所以使用 volatile 告诉编译器不应对这样的对象进行优化。
* volatile 关键字声明的变量，每次访问时都必须从内存中取出值（没有被 volatile 修饰的变量，可能由于编译器的优化，从 CPU 寄存器中取值）
* const 可以是 volatile （如只读的状态寄存器）
* 指针可以是 volatile

### 5. 코드 예시

```cpp
volatile int i = 10;
```

### 8. 인출 체크포인트

- [ ] ‘volatile’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘volatile’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘volatile’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L257` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L264` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## Windows 应用程序入口函数

- **ID**: `os.windows-zlrz` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Windows, GUI

### 1. 한 줄 핵심 정의

GUI（Graphical User Interface）应用，链接器选项：/SUBSYSTEM:WINDOWS CUI（Console User Interface）应用，链接器选项：/SUBSYSTEM:CONSOLE

### 2. 왜 필요한가

‘Windows 应用程序入口函数’은(는) huihut/interview의 `docs/README.md` 원문 “⚙️ 链接装载库 > Windows 应用程序入口函数”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

* GUI（Graphical User Interface）应用，链接器选项：`/SUBSYSTEM:WINDOWS`
* CUI（Console User Interface）应用，链接器选项：`/SUBSYSTEM:CONSOLE`

_tWinMain 与 _tmain 函数声明

```cpp
int WINAPI _tWinMain(
    HINSTANCE hInstanceExe,
    HINSTANCE,
    PTSTR pszCmdLine,
    int nCmdShow);

int _tmain(
    int argc,
    TCHAR *argv[],
    TCHAR *envp[]);
```

应用程序类型|入口点函数|嵌入可执行文件的启动函数
---|---|---
处理ANSI字符（串）的GUI应用程序|_tWinMain(WinMain)|WinMainCRTStartup
处理Unicode字符（串）的GUI应用程序|_tWinMain(wWinMain)|wWinMainCRTStartup
处理ANSI字符（串）的CUI应用程序|_tmain(Main)|mainCRTStartup
处理Unicode字符（串）的CUI应用程序|_tmain(wMain)|wmainCRTStartup
动态链接库（Dynamic-Link Library）|DllMain|_DllMainCRTStartup

### 5. 코드 예시

```cpp
int WINAPI _tWinMain(
    HINSTANCE hInstanceExe,
    HINSTANCE,
    PTSTR pszCmdLine,
    int nCmdShow);

int _tmain(
    int argc,
    TCHAR *argv[],
    TCHAR *envp[]);
```

### 8. 인출 체크포인트

- [ ] ‘Windows 应用程序入口函数’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Windows 应用程序入口函数’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Windows 应用程序入口函数’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L2964` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L2971` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## 가상 메모리와 페이징

- **ID**: `os.virtual-memory-paging` · **난이도**: ★★★★☆ · **빈출**: 5/5 · **품질**: curated
- **English**: Virtual Memory, Paging, Page Table, TLB, Demand Paging

### 1. 한 줄 핵심 정의

가상 메모리는 각 프로세스에 연속된 가상 주소 공간을 주고, MMU와 페이지 테이블로 가상 페이지를 물리 프레임에 매핑해 격리·보호·스왑을 가능하게 하는 추상화다.

### 2. 왜 필요한가

물리 메모리는 한정되어 있고 여러 프로세스가 동시에 실행된다. 가상 주소를 쓰면 프로세스마다 같은 주소를 써도 충돌하지 않고, 실제로 필요한 페이지만 메모리에 올리는 지연 로딩과 디스크 스왑이 가능해진다.

### 3. 내부 동작 메커니즘

1. CPU가 가상 주소를 내면 MMU가 페이지 번호와 오프셋으로 나눈다.
2. 페이지 테이블에서 페이지 번호에 해당하는 PTE를 찾아 물리 프레임 번호를 얻는다. PTE에는 present, writable, user, accessed, dirty 비트가 있다.
3. TLB는 최근 변환을 캐시해 페이지 테이블 접근을 줄인다. TLB miss 시 페이지 테이블 워크가 발생한다.
4. present 비트가 0이면 페이지 폴트가 발생한다. 커널은 디스크에서 페이지를 읽거나, 익명 페이지를 0으로 채우거나, COW 복사를 수행한 뒤 PTE를 갱신하고 명령을 재시작한다.
5. 페이지 교체가 필요하면 LRU 근사(Clock), Working Set 등의 정책으로 희생 페이지를 고른다. dirty 페이지는 먼저 디스크에 기록해야 한다.
6. 프로세스 전환 시 페이지 테이블 베이스 레지스터(CR3)가 바뀌고, 필요하면 TLB를 플러시한다. PCID/ASID로 플러시 비용을 줄이기도 한다.

### 4. 비교와 트레이드오프

| 구분 | 페이징 | 세그멘테이션 |
| :--- | :--- | :--- |
| 단위 | 고정 크기 페이지 | 가변 크기 논리 세그먼트 |
| 단편화 | 내부 단편화 | 외부 단편화 |
| 주소 변환 | 페이지 테이블 | 세그먼트 테이블 |
| 보호 | 페이지 단위 | 논리 영역 단위 |

### 5. 코드 예시

```c
#include <stdio.h>
#include <stdlib.h>

int main(void) {
  // malloc은 가상 주소를 반환하고, 실제 물리 페이지는 접근 시점에 매핑될 수 있다.
  size_t n = 1 << 20; // 1MiB
  char* p = malloc(n);
  if (!p) return 1;
  p[0] = 'A';          // 첫 페이지에 접근 -> 페이지 폴트로 물리 프레임 할당
  printf("%p %c\n", (void*)p, p[0]);
  free(p);
  return 0;
}
```

`/proc/<pid>/maps`와 `/proc/<pid>/smaps`에서 프로세스의 가상 메모리 매핑과 실제 상주 페이지를 확인할 수 있다.

### 6. 흔한 오개념

- **오개념**: malloc하면 즉시 물리 메모리가 할당된다.
  - **실제**: 가상 주소 범위만 예약하고, 실제 물리 페이지는 첫 접근 시 페이지 폴트로 할당되는 경우가 많다. 이것이 demand paging과 overcommit의 기반이다.
- **오개념**: 가상 주소는 물리 주소와 1:1로 대응된다.
  - **실제**: 페이지 단위로 매핑되며, 여러 가상 페이지가 같은 물리 프레임을 공유할 수도 있고(COW, 공유 라이브러리), 아예 매핑되지 않을 수도 있다.
- **오개념**: TLB miss가 곧 페이지 폴트다.
  - **실제**: TLB miss는 페이지 테이블을 다시 읽으면 해결된다. 페이지 폴트는 PTE의 present 비트가 0이거나 보호 위반일 때 발생하는 더 무거운 사건이다.

### 7. 엣지 케이스

- 스래싱은 Working Set이 물리 메모리를 초과해 페이지 폴트가 폭증하는 상태다. 프로세스 수를 줄이거나 메모리를 늘려야 한다.
- `mmap`은 파일을 가상 주소에 매핑해 read/write 복사를 줄인다.
- huge page는 TLB reach를 늘려 대규모 메모리 워크로드의 변환 비용을 줄인다.

### 8. 인출 체크포인트

- [ ] 가상 주소 → 페이지 테이블 → 물리 프레임 변환 과정을 설명했는가
- [ ] 페이지 폴트와 TLB miss를 구분했는가
- [ ] 가상 메모리가 격리·지연 로딩·스왑을 가능하게 하는 이유를 설명했는가

### 9. 원문 근거

- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## CPU 캐시와 지역성(Locality)

- **ID**: `os.cpu-cache-locality` · **난이도**: ★★★★☆ · **빈출**: 4/5 · **품질**: curated
- **English**: CPU Cache, Cache Line, Spatial/Temporal Locality, False Sharing, MESI

### 1. 한 줄 핵심 정의

CPU 캐시는 메인 메모리보다 빠른 작은 저장소로, 최근 접근한 데이터(시간 지역성)와 인접한 데이터(공간 지역성)를 캐시 라인 단위로 가져와 평균 메모리 지연을 줄인다.

### 2. 왜 필요한가

CPU는 메모리보다 수십~수백 배 빠르다. 캐시 친화적인 자료구조와 순회 순서를 선택하면 같은 알고리즘도 몇 배 빨라지고, false sharing이나 포인터 추적은 성능을 크게 떨어뜨린다.

### 3. 내부 동작 메커니즘

1. 캐시는 64바이트 안팎의 캐시 라인 단위로 데이터를 가져온다. 배열을 순차 접근하면 한 번의 라인 로드로 여러 원소를 사용할 수 있다.
2. L1/L2/L3로 계층이 나뉘고, 코어 전용과 공유 캐시가 있다. 접근 지연은 L1 ~4 cycles, L3 ~40 cycles, DRAM ~200+ cycles 수준이다.
3. **시간 지역성**: 최근 접근한 데이터를 다시 사용한다.
4. **공간 지역성**: 인접한 주소를 곧 사용한다.
5. 캐시는 set-associative 구조로 매핑되며, 같은 set에 몰리면 conflict miss가 발생한다.
6. 멀티코어에서는 MESI 같은 캐시 일관성 프로토콜로 라인 상태를 관리한다. 서로 다른 코어가 같은 라인의 다른 변수를 쓰면 false sharing으로 라인이 계속 무효화된다.

### 4. 비교와 트레이드오프

| 패턴 | 캐시 효율 | 이유 |
| :--- | :--- | :--- |
| 배열 순차 순회 | 높음 | 공간 지역성 |
| 연결 리스트 순회 | 낮음 | 포인터 추적, 불연속 |
| 해시 테이블 랜덤 접근 | 중간 | 지역성 낮음 |
| 행 우선 행렬 순회 | 높음 | 메모리 연속성 |

### 5. 코드 예시

```c
// 행 우선(row-major) 배열은 행 단위로 순회할 때 캐시 친화적이다.
for (int i = 0; i < N; i++) {
  for (int j = 0; j < N; j++) {
    sum += matrix[i][j]; // 연속 접근
  }
}

// 열 단위 순회는 캐시 라인을 건너뛰어 느리다.
for (int j = 0; j < N; j++) {
  for (int i = 0; i < N; i++) {
    sum += matrix[i][j];
  }
}
```

false sharing은 서로 다른 스레드가 같은 캐시 라인의 다른 변수를 갱신할 때 발생한다. 변수를 라인 크기로 패딩하거나 스레드별 로컬 집계 후 합치는 방법을 쓴다.

### 6. 흔한 오개념

- **오개념**: 캐시는 바이트 단위로 필요한 데이터만 가져온다.
  - **실제**: 캐시 라인 단위로 인접 데이터를 함께 가져온다. 그래서 사용하지 않는 데이터까지 올라와 캐시 오염이 생길 수 있다.
- **오개념**: 멀티스레드에서 서로 다른 변수를 쓰면 캐시 경쟁이 없다.
  - **실제**: 두 변수가 같은 캐시 라인에 있으면 false sharing으로 라인 소유권이 계속 오가 성능이 떨어진다.
- **오개념**: L3 캐시가 있으면 메모리 접근 패턴은 중요하지 않다.
  - **실제**: L3도 유한하고 공유되며, 순차 접근과 랜덤 접근의 차이는 여전히 크다. 알고리즘의 메모리 접근 패턴이 성능을 좌우한다.

### 7. 엣지 케이스

- `perf stat`의 cache-misses, cache-references로 실제 미스율을 확인한다.
- AoS(Array of Structs)와 SoA(Struct of Arrays)는 접근 패턴에 따라 유리한 쪽이 다르다.
- NUMA 시스템에서는 어느 소켓의 메모리에 접근하는지도 지연에 영향을 준다.

### 8. 인출 체크포인트

- [ ] 시간 지역성과 공간 지역성을 예로 설명했는가
- [ ] 캐시 라인 단위 로딩이 순차 접근을 빠르게 하는 이유를 설명했는가
- [ ] false sharing의 원인과 완화 방법을 설명했는가

### 9. 원문 근거

- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md
- `papers-we-love/README.md` — https://github.com/papers-we-love/blob/HEAD/README.md

---

## Battleship Game Engine — 설계 요구사항

- **ID**: `os.battleship-game-engine-설계-요구사항-2yhh` · **난이도**: ★★★★☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Battleship Game Engine, Battleship Game Engine

### 1. 한 줄 핵심 정의

Battleship Game Engine (BGE) implements the classic turn-based board game as a package that's separated from any presentation layer. This is a type of architectural pattern that useful in many application since it allows any number of apps to utilize the same service.

### 2. 왜 필요한가

‘Battleship Game Engine — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/3-Advanced/Battleship-Game-Engine.md` 원문 “Battleship Game Engine”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Battleship Game Engine

**Tier:** 3-Advanced

Battleship Game Engine (BGE) implements the classic turn-based board game as a
package that's separated from any presentation layer. This is a type of
architectural pattern that useful in many application since it allows
any number of apps to utilize the same service.

The BGE itself is invoked through a series of function calls rather than
through directly coupled end user actions. In this respect using the BGE is
is similar to using an API or a series of routes exposed by a web server.

This challenge requires that you develop the BGE and a very thin, text-based
presentation layer for testing that's separate from the engine itself. Due to
this the User Stories below are divided two sets - one for the BGE and one
for the text-based presentation layer.

BGE is responsible for maintaining game state.

## User Stories

### BGE

-   [ ] Caller can invoke a `startGame()` function to begin a 1-player game. This function will generate an 8x8 game board consisting of 3 ships having a width of one square and a length of:

    -   Destroyer: 2 squares
    -   Cruiser: 3 squares
    -   Battleship: 4 squares

    `startGame()` will randomly place these ships on the board in any direction and will return an array representing ship placement.

-   [ ] Caller can invoke a `shoot()` function passing the target row and column coordinates of the targeted cell on the game board. `shoot()` will return indicators representing if the shot resulted in a hit or miss, the number of ships left (i.e. not yet sunk), the ship placement array, and an updated hits and misses array.

    Cells in the hits and misses array will contain a space if they have yet to be targeted, `O` if they were targeted but no part of a ship was at that location, or `X` if the cell was occupied by part of a ship.

### Text-based Presentation Layer

-   [ ] User can see the hits and misses array displayed as a 2 dimensional character representation of the game board returned by the `startGame()` function.
-   [ ] User can be prompted to enter the coordinates of a target square on the game board.
-   [ ] User can see an updated hits and misses array display after taking a shot.
-   [ ] User can see a message after each shot indicating whether the shot resulted in a hit or miss.
-   [ ] User can see an congratulations message after the shot that sinks the last remaining ship.
-   [ ] User can be prompted to play again at the end of each game. Declining to play again stops the game.

## Bonus features

### BGE

-   [ ] Caller can specify the number of rows and columns in the game board as a parameter to the `startGame()` function.
-   [ ] Caller can invoke a `gameStats()` function that returns a Javascript object containing metrics for the current game. For example, number of turns played, current number of hits and misses, etc.
-   [ ] Caller can specify the number of players (1 or 2) when calling `startGame()` which will generate one board for each player randomly populated with ships.

    `shoot()` will accept the player number the shot is being made for along with the coordinates of the shot. The data it returns will be for that player.

### Text-based Presentation Layer

-   [ ] User can see the current game statics at any point by entering the phrase `stats` in place of target coordinates. (Note that this requires the `gameStats()` function in the BGE)
-   [ ] User can specify a two player game is to be played, with each player alternating turns in the same terminal session (Note that this requires corresponding Bonus Features in the BGE)
-   [ ] User can see the player number in prompts associated with the inputs in each turn.
-   [ ] User can see both players boards at the end of each turn.

## Useful links and resources

-   [Battleship Game (Wikipedia)](<https://en.wikipedia.org/wiki/Battleship_(game)>)
-   [Battleship Game Rules (Hasbro)](https://www.hasbro.com/common/instruct/battleship.pdf)

## Example projects

This YouTube video shows how a text-based [Battleship Game](https://www.youtube.com/watch?v=TKksu3JXTTM) is played.

The following example is provided as a demonstration of the Battleship game if it is unfamiliar to you. Remember you are to implement a text based presentation layer for testing.

-   [Battleship Game by Chris Brody](https://codepen.io/CodifyAcademy/pen/ByBEOz)

### 8. 인출 체크포인트

- [ ] ‘Battleship Game Engine — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Battleship Game Engine — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Battleship Game Engine — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/3-Advanced/Battleship-Game-Engine.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/3-Advanced/Battleship-Game-Engine.md

---

## Bit Masks — 설계 요구사항

- **ID**: `os.bit-masks-설계-요구사항-1xtq` · **난이도**: ★★★★☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Bit Masks, Bit Masks

### 1. 한 줄 핵심 정의

It's difficult to find an app that doesn't rely on some form of conditional logic to implement its functionality. This is almost always performed using statements like: If and switch statements work well for a limited number of conditionals, but what if your app had 10's or 100's of conditionals to evaluate? Luckily, there's another way.

### 2. 왜 필요한가

‘Bit Masks — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/Bit-Masks-App.md` 원문 “Bit Masks”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Bit Masks

**Tier:** 2-Intermediate

It's difficult to find an app that doesn't rely on some form of conditional
logic to implement its functionality. This is almost always performed using 
statements like:
```
if (processAccount === true) { 
  /* do something */
}
```
If and switch statements work well for a limited number of conditionals, but
what if your app had 10's or 100's of conditionals to evaluate? Luckily, there's
another way.

The goal of the Bit Masks app is demonstrate how to use bit masks to evaluate
longer sequences of switches without having to rely on long strings of 
conditional statements.

## User Stories

-   [ ] User can see a vertical list of checkboxes with the following cities
and their timezones:
    - Moscow: GMT +3
    - Paris: GMT +2
    - Berlin: GMT +2
    - Brussels: GMT +2
    - Amsterdam: GMT +2
    - Rome: GMT +2 
    - London: GMT +1
    - Dublin: GMT +1
    - New York: GMT -4
    - Washington, DC: GMT -4
    - St. Louis: GMT -5
    - Los Angeles: GMT -7
    - Tokyo: GMT +9
    - Beijing: GMT +8
    - Ho Chi Mihn City: GMT +7
    - Mumbai: GMT +5
-   [ ] User can see a GMT search box where an integer representing a GMT offset
can be entered into and a 'Find Cities' button.
-   [ ] User can click the 'Find Cities' button to display the names of the
cities in that GMT offset in an output area.

### Developer Notes

For this exercise the developer should use sequences of 24 
binary bits, each corresponding a GMT time zone from +12 to -12 to map cities
to their timezones. 

Searches should be conducted by combining a bit mask for the desired time zone
against the city-specific bit sequences to identify matches. Determining if a 
city meets the search criteria shouldn't rely on a statement such as
```
if (city[i].gmtOffset === searchOffset ) {
  /* Found it! */
}
```
It should instead rely on a bitwise operation.

## Bonus features

-   [ ] User can search for cities NOT in the GMT offset entered in the 
search box.
-   [ ] User can see a summary count of the number of cities that met the
search criteria.

## Useful links and resources

- [World Time Zones](https://greenwichmeantime.com/time-zone/definition/)
- [Bitwise Operators (MDN)](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/Bitwise_Operators)

## Example projects

[Bitwise Operation](https://codepen.io/Lunoware/pen/VBZgQd)

### 5. 코드 예시

```
if (processAccount === true) { 
  /* do something */
}
```

### 8. 인출 체크포인트

- [ ] ‘Bit Masks — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Bit Masks — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Bit Masks — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/Bit-Masks-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/Bit-Masks-App.md

---

## Boole Bots Game — 설계 요구사항

- **ID**: `os.boole-bots-game-설계-요구사항-o69x` · **난이도**: ★★★★☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Boole Bots Game, Boole Bots Game

### 1. 한 줄 핵심 정의

Boole Bots is a game that is not only fun, but also an aid in helping to understand basic Boolean logic. This game has an arena of 8x8 game tiles in which your bots move at random speeds and trajectories. The Bots are assigned boolean values of 0 or 1 and boolean operations - AND, OR, NOR, NOT.

### 2. 왜 필요한가

‘Boole Bots Game — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/3-Advanced/Boole-Bot-Game.md` 원문 “Boole Bots Game”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Boole Bots Game

**Tier:** 3-Advanced

Boole Bots is a game that is not only fun, but also an aid in helping to 
understand basic Boolean logic. This game has an arena of 8x8 game tiles in
which your bots move at random speeds and trajectories. The Bots are assigned
boolean values of 0 or 1 and boolean operations - AND, OR, NOR, NOT. 

When a bot collides with another bot its boolean operation is applied to both
it and the other bots' boolean value to determine which one wins or looses, or
if the collision results in a tie. Loosing bots disappear and winning bots 
continue moving about the arena until only one remains.

### Requirements & Constraints

- Developers may use graphics and game physics libraries to build the game.

## User Stories

-   [ ] User can see the game window with these components
    - Game configuration input panel
    - Leaderboard showing bots ranked by their scores
    - Game controls
    - Arena of 8x8 game tiles where the bots battle

### Game Configuration Panel
-   [ ] User can see a game configuration panel with these subcomponents:
    - Four bot panels with controls to allow the user to input a unique bot 
    name, select its Boolean value and operation, select the bots speed using a 
    slider, and a dropdown to specify its starting direction - North, South, 
    East, West
-   [ ] User can enter a unique name for each bot into an input text box
-   [ ] User can see an error message if the name entered is the same name
assigned to another bot.
-   [ ] User can select the bots Boolean value (0 or 1) from a dropdown.
-   [ ] User can select a bots Boolean operation from a dropdown - AND, OR, XOR,
or NOT.
-   [ ] User can move the speed slider to set a bots speed
-   [ ] User can select a bots starting direction from the direction dropdown.
-   [ ] User can see the bot randomly assigned to a tile in the arena once its
name has been defined.

### Game Controls
-   [ ] User can a button in the game control panel to 'Battle!'
-   [ ] User can click the 'Battle!' button to start the bot battle in the arena.
-   [ ] User can see bots move based on the speed and direction assigned to them.
-   [ ] User can see the 'Battle!' button text change to 'Stop!' once a battle
is started.
-   [ ] User can click the 'Stop!' button to halt gameplay
-   [ ] User can see the 'Stop!' button text change back to 'Battle!' once a
single bot wins the match.

### Arena
-   [ ] User can see bots bounce off the boundary walls of the arena in a new
direction
-   [ ] User can see bots pause for an instant when they collide.
-   [ ] User can see a bot disappear after colliding if the result of it's 
boolean operation appied to its boolean value and that of the bot is has 
collided with result in 0.
-   [ ] User can see a bot that wins a collision resume its path at the same 
speed and direction.
-   [ ] User can see both colliding bots resume their paths at the same speed
and direction in the event of a tie. In other words, when the collision resulted
in the same boolean result (0 or 1) for both.
-   [ ] User can see gameplay stop when only one bot remains.

### Leaderboard
-   [ ] User can see the display of wins and losses for each bot on the
leaderboard
-   [ ] User can see the tally of wins incremented for bots winning a collision.
-   [ ] User can see the tally of losses decremented for bots loosing a collision.

## Bonus features

-   [ ] User can see a log panel displaying the details of game milestones.
Hint: This may be useful to the Developer during development and debugging.
-   [ ] User can see a game clock displaying current elapsed game time that is
updated every second.
-   [ ] User may choose a bots starting direction as North, Northeast, Southeast,
South, Southwest, West, or Northwest.
-   [ ] User may specify the dimensions of the arena.
-   [ ] User may select an unique icon for a bot from a palette of icons. Icons
in the palette are disabled once they are assigned.
-   [ ] User can see the bot with the most wins highlighted in some way in the
Leaderboard.

## Useful links and resources

- [George Boole (Wikipedia)](https://en.wikipedia.org/wiki/George_Boole)
- [Boolean Algebra (Wikipedia)](https://en.wikipedia.org/wiki/Boolean_algebra)
- [Video Game Physics Tutorial - Part I: An Introduction to Rigid Body Dynamics](https://www.toptal.com/game/video-game-physics-part-i-an-introduction-to-rigid-body-dynamics)

## Example projects

- N/a

### 8. 인출 체크포인트

- [ ] ‘Boole Bots Game — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Boole Bots Game — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Boole Bots Game — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/3-Advanced/Boole-Bot-Game.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/3-Advanced/Boole-Bot-Game.md

---

## Contribution Tracker — 설계 요구사항

- **ID**: `os.contribution-tracker-설계-요구사항-6a29` · **난이도**: ★★★★☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Contribution Tracker, Contribution Tracker

### 1. 한 줄 핵심 정의

In the Charity Finder project you created an app to help you locate a charity worthy of your contributions. Once a contribution has been made the goal of the Contribution Tracker app is to track it so to provide users with a record of all contributions for use in monitoring how funds are being directed and to provide records for financial reporting purposes. For example, for tax reporting.

### 2. 왜 필요한가

‘Contribution Tracker — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/3-Advanced/Contribution-Tracker-App.md` 원문 “Contribution Tracker”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Contribution Tracker

**Tier:** 3-Advanced

In the [Charity Finder](../2-Intermediate/Charity-Finder-App.md) project you created an app to
help you locate a charity worthy of your contributions. Once a contribution
has been made the goal of the Contribution Tracker app is to track it so to
provide users with a record of all contributions for use in monitoring how
funds are being directed and to provide records for financial reporting 
purposes. For example, for tax reporting.

### Constraints

- Developers may use Vanilla JS, or a framework of their choice (like React,
VueJS, etc.).

- Developers should not use libraries for calculating and manipulating monetary
amounts. All calculation and formatting should be done in the language chosen
to develop the application.

- Developers may use a graphics presentation library or service of their choice,
like [AMCharts](https://www.amcharts.com/).

- Developers may choose to have transactions persist across sessions using
either files or databases. Sensitive data, like transactions, must not be 
maintained in local storage. Remember that although you can implement
protections it is impossible to totally secure browser applications.

## User Stories

-   [ ] User can see a Navigation Bar at the top of each page containing the
application name and a "hamburger" menu with these option:
    - Dashboard
    - Transactions
-   [ ] User can see a Footer Bar at the bottom of each page containing an
About link

### Dashboard Page
-   [ ] User can see the Dashboard page when the app is started containing 
graphical summaries of the following key metrics. The graphical representation
for each is left up to the Developer.
    - Contributions by month for the current year
    - Total contributions by year
    - Contribution increase/decrease by year
    - Average contribution amount by month and year
-   [ ] User can return to the Dashboard page, if currently on another page, by
clicking on the 'Dashboard' option in the hamburger menu in the Navigation Bar.

### Transactions Page
-   [ ] User can see a transaction input panel containing the following:
    - Transaction date
    - Payee name
    - Amount
    - Memo
    - Action buttons - 'Clear', 'Add'
-   [ ] User can see a tabular transaction ledger containing previously 
entered transactions. Each row will also contain a 'Modify' and a 'Delete' 
button.
-   [ ] User can enter values describing the transaction into the input fields
-   [ ] User can click the 'Clear' button to reset all input fields to an
empty state.
-   [ ] User can click the 'Add' button to validate the input that has been
entered, add the validated entry to the transaction ledger, and clear the input
fields.
-   [ ] User can see a consolidated error message detailing any errors detected
in input fields, including:
    - Invalid date 
    - Blank Payee name
    - Non-numeric amount field
-   [ ] User can click on the 'Update' button to modify a previously entered
transaction. The transaction details will be copied to the transaction input
panel and the 'Add' button will change to 'Modify'.
-   [ ] User can change values in the input fields and click the 'Modify' to
validate the input and update that transactions entry in the ledger. If
successful the 'Modify' button will change back to 'Add' and the input fields
will be cleared.
-   [ ] User can click the 'Delete' button to remove a previously entered
transaction. A popup dialog will be displayed containing 'Cancel' and 'Okay'
buttons to cancel or confirm the delete. If the delete is confirmed the 
transaction will be removed from the ledger.
-   [ ] User can return to the Transactions page, if currently on another page,
by clicking on the 'Transactions' option in the hamburger menu in the Navigation
Bar.

### About Page
-   [ ] User can click the About link in the Footer Bar to display information
about the Developer.
-   [ ] User can see links to the Developers GitHub and social media accounts 
including social media icons (like the Twitter icon).

## Bonus features

-   [ ] User can click in the transaction date field to display a calendar
the date can be selected from rather than manually entering it.
-   [ ] User can see alternating row background colors in the transaction ledger.
-   [ ] User can click on a column heading in the transaction ledger to toggle
the sort sequence on the values in that column.
-   [ ] User can see a PDF option near the Transaction Ledger to create a PDF
of all transactions (Hint: checkout how this capability can be implemented via 
[Puppeteer](https://github.com/GoogleChrome/puppeteer)).

## Useful links and resources

- [How to Handle Monetary Values in Javascript](https://frontstuff.io/how-to-handle-monetary-values-in-javascript)
- [How to Format Number as Currency](https://flaviocopes.com/how-to-format-number-as-currency-javascript/)
- [Mintable (GitHub)](https://github.com/kevinschaich/mintable)

## Example projects

N/a

### 8. 인출 체크포인트

- [ ] ‘Contribution Tracker — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Contribution Tracker — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Contribution Tracker — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/3-Advanced/Contribution-Tracker-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/3-Advanced/Contribution-Tracker-App.md

---

## Effective C++

- **ID**: `os.effective-c-1g7x` · **난이도**: ★★★★☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Effective, Object-Oriented

### 1. 한 줄 핵심 정의

1. 视 C++ 为一个语言联邦（C、Object-Oriented C++、Template C++、STL） 2. 宁可以编译器替换预处理器（尽量以 const、enum、inline 替换 #define） 3. 尽可能使用 const 4. 确定对象被使用前已先被初始化（构造时赋值（copy 构造函数）比 default 构造后赋值（copy assignment）效率高） 5. 了解 C++ 默默编写并调用哪些函数（编译器暗自为 class 创建 default 构造函数、copy 构造函数、copy assignment 操作符、析构函数） 6. 若不想使用编译器自动生成的函数，就应该明确拒绝（将不想使用的成员函数声明为 private，并且不予实现） 7. 为多态基类声明 virtual 析构函数（如果 class 带有任何 virtual 函数，它就应该拥有一个 virtual 析构函数） 8. 别让异常逃离析…

### 2. 왜 필요한가

‘Effective C++’은(는) huihut/interview의 `docs/README.md` 원문 “⭐️ Effective > Effective C++”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

1. 视 C++ 为一个语言联邦（C、Object-Oriented C++、Template C++、STL）
2. 宁可以编译器替换预处理器（尽量以 `const`、`enum`、`inline` 替换 `#define`）
3. 尽可能使用 const
4. 确定对象被使用前已先被初始化（构造时赋值（copy 构造函数）比 default 构造后赋值（copy assignment）效率高）
5. 了解 C++ 默默编写并调用哪些函数（编译器暗自为 class 创建 default 构造函数、copy 构造函数、copy assignment 操作符、析构函数）
6. 若不想使用编译器自动生成的函数，就应该明确拒绝（将不想使用的成员函数声明为 private，并且不予实现）
7. 为多态基类声明 virtual 析构函数（如果 class 带有任何 virtual 函数，它就应该拥有一个 virtual 析构函数）
8. 别让异常逃离析构函数（析构函数应该吞下不传播异常，或者结束程序，而不是吐出异常；如果要处理异常应该在非析构的普通函数处理）
9. 绝不在构造和析构过程中调用 virtual 函数（因为这类调用从不下降至 derived class）
10. 令 `operator=` 返回一个 `reference to *this` （用于连锁赋值）
11. 在 `operator=` 中处理 “自我赋值”
12. 赋值对象时应确保复制 “对象内的所有成员变量” 及 “所有 base class 成分”（调用基类复制构造函数）
13. 以对象管理资源（资源在构造函数获得，在析构函数释放，建议使用智能指针，资源取得时机便是初始化时机（Resource Acquisition Is Initialization，RAII））
14. 在资源管理类中小心 copying 行为（普遍的 RAII class copying 行为是：抑制 copying、引用计数、深度拷贝、转移底部资源拥有权（类似 auto_ptr））
15. 在资源管理类中提供对原始资源（raw resources）的访问（对原始资源的访问可能经过显式转换或隐式转换，一般而言显示转换比较安全，隐式转换对客户比较方便）
16. 成对使用 new 和 delete 时要采取相同形式（`new` 中使用 `[]` 则 `delete []`，`new` 中不使用 `[]` 则 `delete`）
17. 以独立语句将 newed 对象存储于（置入）智能指针（如果不这样做，可能会因为编译器优化，导致难以察觉的资源泄漏）
18. 让接口容易被正确使用，不易被误用（促进正常使用的办法：接口的一致性、内置类型的行为兼容；阻止误用的办法：建立新类型，限制类型上的操作，约束对象值、消除客户的资源管理责任）
19. 设计 class 犹如设计 type，需要考虑对象创建、销毁、初始化、赋值、值传递、合法值、继承关系、转换、一般化等等。
20. 宁以 pass-by-reference-to-const 替换 pass-by-value （前者通常更高效、避免切割问题（slicing problem），但不适用于内置类型、STL迭代器、函数对象）
21. 必须返回对象时，别妄想返回其 reference（绝不返回 pointer 或 reference 指向一个 local stack 对象，或返回 reference 指向一个 heap-allocated 对象，或返回 pointer 或 reference 指向一个 local static 对象而有可能同时需要多个这样的对象。）
22. 将成员变量声明为 private（为了封装、一致性、对其读写精确控制等）
23. 宁以 non-member、non-friend 替换 member 函数（可增加封装性、包裹弹性（packaging flexibility）、机能扩充性）
24. 若所有参数（包括被this指针所指的那个隐喻参数）皆须要类型转换，请为此采用 non-member 函数
25. 考虑写一个不抛异常的 swap 函数
26. 尽可能延后变量定义式的出现时间（可增加程序清晰度并改善程序效率）
27. 尽量少做转型动作（旧式：`(T)expression`、`T(expression)`；新式：`const_cast<T>(expression)`、`dynamic_cast<T>(expression)`、`reinterpret_cast<T>(expression)`、`static_cast<T>(expression)`、；尽量避免转型、注重效率避免 dynamic_casts、尽量设计成无需转型、可把转型封装成函数、宁可用新式转型）
28. 避免使用 handles（包括 引用、指针、迭代器）指向对象内部（以增加封装性、使 const 成员函数的行为更像 const、降低 “虚吊号码牌”（dangling handles，如悬空指针等）的可能性）
29. 为 “异常安全” 而努力是值得的（异常安全函数（Exception-safe functions）即使发生异常也不会泄露资源或允许任何数据结构败坏，分为三种可能的保证：基本型、强列型、不抛异常型）
30. 透彻了解 inlining 的里里外外（inlining 在大多数 C++ 程序中是编译期的行为；inline 函数是否真正 inline，取决于编译器；大部分编译器拒绝太过复杂（如带有循环或递归）的函数 inlining，而所有对 virtual 函数的调用（除非是最平淡无奇的）也都会使 inlining 落空；inline 造成的代码膨胀可能带来效率损失；inline 函数无法随着程序库的升级而升级）
31. 将文件间的编译依存关系降至最低（如果使用 object references 或 object pointers 可以完成任务，就不要使用 objects；如果能够，尽量以 class 声明式替换 class 定义式；为声明式和定义式提供不同的头文件）
32. 确定你的 public 继承塑模出 is-a（是一种）关系（适用于 base classes 身上的每一件事情一定适用于 derived classes 身上，因为每一个 derived class 对象也都是一个 base class 对象）
33. 避免遮掩继承而来的名字（可使用 using 声明式或转交函数（forwarding functions）来让被遮掩的名字再见天日）
34. 区分接口继承和实现继承（在 public 继承之下，derived classes 总是继承 base class 的接口；pure virtual 函数只具体指定接口继承；非纯 impure virtual 函数具体指定接口继承及缺省实现继承；non-virtual 函数具体指定接口继承以及强制性实现继承）
35. 考虑 virtual 函数以外的其他选择（如 Template Method 设计模式的 non-virtual interface（NVI）手法，将 virtual 函数替换为 “函数指针成员变量”，以 `tr1::function` 成员变量替换 virtual 函数，将继承体系内的 virtual 函数替换为另一个继承体系内的 virtual 函数）
36. 绝不重新定义继承而来的 non-virtual 函数
37. 绝不重新定义继承而来的缺省参数值，因为缺省参数值是静态绑定（statically bound），而 virtual 函数却是动态绑定（dynamically bound）
38. 通过复合塑模 has-a（有一个）或 “根据某物实现出”（在应用域（application domain），复合意味 has-a（有一个）；在实现域（implementation domain），复合意味着 is-implemented-in-terms-of（根据某物实现出））
39. 明智而审慎地使用 private 继承（private 继承意味着 is-implemented-in-terms-of（根据某物实现出），尽可能使用复合，当 derived class 需要访问 protected base class 的成员，或需要重新定义继承而来的时候 virtual 函数，或需要 empty base 最优化时，才使用 private 继承）
40. 明智而审慎地使用多重继承（多继承比单一继承复杂，可能导致新的歧义性，以及对 virtual 继承的需要，但确有正当用途，如 “public 继承某个 interface class” 和 “private 继承某个协助实现的 class”；virtual 继承可解决多继承下菱形继承的二义性问题，但会增加大小、速度、初始化及赋值的复杂度等等成本）
41. 了解隐式接口和编译期多态（class 和 templates 都支持接口（interfaces）和多态（polymorphism）；class 的接口是以签名为中心的显式的（explicit），多态则是通过 virtual 函数发生于运行期；template 的接口是奠基于有效表达式的隐式的（implicit），多态则是通过 template 具现化和函数重载解析（function overloading resolution）发生于编译期）
42. 了解 typename 的双重意义（声明 template 类型参数时，前缀关键字 class 和 typename 的意义完全相同；请使用关键字 typename 标识嵌套从属类型名称，但不得在基类列（base class lists）或成员初值列（member initialization list）内以它作为 base class 修饰符）
43. 学习处理模板化基类内的名称（可在 derived class templates 内通过 `this->` 指涉 base class templates 内的成员名称，或藉由一个明白写出的 “base class 资格修饰符” 完成）
44. 将与参数无关的代码抽离 templates（因类型模板参数（non-type template parameters）而造成代码膨胀往往可以通过函数参数或 class 成员变量替换 template 参数来消除；因类型参数（type parameters）而造成的代码膨胀往往可以通过让带有完全相同二进制表述（binary representations）的实现类型（instantiation types）共享实现码）
45. 运用成员函数模板接受所有兼容类型（请使用成员函数模板（member function templates）生成 “可接受所有兼容类型” 的函数；声明 member templates 用于 “泛化 copy 构造” 或 “泛化 assignment 操作” 时还需要声明正常的 copy 构造函数和 copy assignment 操作符）
46. 需要类型转换时请为模板定义非成员函数（当我们编写一个 class template，而它所提供之 “与此 template 相关的” 函数支持 “所有参数之隐式类型转换” 时，请将那些函数定义为 “class template 内部的 friend 函数”）
47. 请使用 traits classes 表现类型信息（traits classes 通过 templates 和 “templates 特化” 使得 “类型相关信息” 在编译期可用，通过重载技术（overloading）实现在编译期对类型执行 if...else 测试）
48. 认识 template 元编程（模板元编程（TMP，template metaprogramming）可将工作由运行期移往编译期，因此得以实现早期错误侦测和更高的执行效率；TMP 可被用来生成 “给予政策选择组合”（based on combinations of policy choices）的客户定制代码，也可用来避免生成对某些特殊类型并不适合的代码）
49. 了解 new-handler 的行为（set\_new\_handler 允许客户指定一个在内存分配无法获得满足时被调用的函数；nothrow new 是一个颇具局限的工具，因为它只适用于内存分配（operator new），后继的构造函数调用还是可能抛出异常）
50. 了解 new 和 delete 的合理替换时机（为了检测运用错误、收集动态分配内存之使用统计信息、增加分配和归还速度、降低缺省内存管理器带来的空间额外开销、弥补缺省分配器中的非最佳齐位、将相关对象成簇集中、获得非传统的行为）
51. 编写 new 和 delete 时需固守常规（operator new 应该内含一个无穷循环，并在其中尝试分配内存，如果它无法满足内存需求，就应该调用 new-handler，它也应该有能力处理 0 bytes 申请，class 专属版本则还应该处理 “比正确大小更大的（错误）申请”；operator delete 应该在收到 null 指针时不做任何事，class 专属版本则还应该处理 “比正确大小更大的（错误）申请”）
52. 写了 placement new 也要写 placement delete（当你写一个 placement operator new，请确定也写出了对应的 placement operator delete，否则可能会发生隐微而时断时续的内存泄漏；当你声明 placement new 和 placement delete，请确定不要无意识（非故意）地遮掩了它们地正常版本）
53. 不要轻忽编译器的警告
54. 让自己熟悉包括 TR1 在内的标准程序库（TR1，C++ Technical Report 1，C++11 标准的草稿文件）
55. 让自己熟悉 Boost（准标准库）

### 8. 인출 체크포인트

- [ ] ‘Effective C++’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Effective C++’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Effective C++’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `huihut/interview/docs/README.md#L1246` — https://github.com/huihut/interview/blob/HEAD/docs/README.md
- `huihut/interview/README.md#L1253` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## Flip Art — 설계 요구사항

- **ID**: `os.flip-art-설계-요구사항-jp8q` · **난이도**: ★★★★☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Flip Art, Flip Art

### 1. 한 줄 핵심 정의

Many developers have found that adding animation to an application is a useful technique that adds impact to the UI, to make it more appealing to its users, and to explain complex subject matter. But, as a developer how do you create these and how do you know what images make effective animations?

### 2. 왜 필요한가

‘Flip Art — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/Flip-Art-App.md` 원문 “Flip Art”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Flip Art

**Tier:** 2-Intermediate

Many developers have found that adding animation to an application is a
useful technique that adds impact to the UI, to make it more appealing to its users,
and to explain complex subject matter. But, as a developer how do you create 
these and how do you know what images make effective animations?

The objective of the Flip Art app is to address both of these needs by 
providing a simple way to collect and arrange a set of images into an
animated sequence that can be replayed and adjusted to achieve the desired
impact and effect.

### Requirements & Constraints

Developers should not rely on animation or graphics libraries to implement
this app. Instead, try using vanilla Javascript, CSS, and HTML.

## User Stories

-   [ ] User can see the following primary components in the app window:
    - Configuration panel containing elements used to tailor the animation
    process.
    - Operation buttons
    - Animation display panel animations will be presented in

### Configuration Panel
-   [ ] User can see eight thumbnails that will contain individual animation 
frames
-   [ ] User can see a button under each thumbnail - '+'
-   [ ] User can click the '+' button to add a new image to an empty thumbnail
-   [ ] User can see a file open dialog when the '+' button is clicked to 
allow an `.jpg` image to be loaded into the thumbnail. 
-   [ ] User can see the '+' button label change to '-' after a thumbnail is
loaded.
-   [ ] User can click the '-' button to remove or replace a thumbnail.
-   [ ] User can see an 'Transition Speed' slider control. 
-   [ ] User can adjust the 'Transition Speed' slider from slow to fast to
adjust the transition time between thumbnails in the Animation Display.

### Operation Buttons
-   [ ] User can see two buttons - 'Clear Configuration' and 'Start Animation'
-   [ ] User can see the 'Start Animation' button disabled until at least one
thumbnail has been added via the Configuration Panel.
-   [ ] User can click the 'Clear Configuration' button to clear all thumbnails
from the configuration panel.
-   [ ] User can click the 'Start Animation' button to begin the Animation 
Display panel
-   [ ] User can see the 'Start Animation' button label change to 'Stop
Animation' once an animation has been started.
-   [ ] User can click the 'Stop Animation' button to halt the animation in
the animation display
-   [ ] User can see the 'Stop Animation' button label change to 'Start
Animation' when an animation has been stopped.

### Animation Display Panel
-   [ ] User can see thumbnails added in the Configuration panel displayed
when theh 'Start Animation' button is clicked. 
-   [ ] User can see thumbnails transtion from one to the next at the rate
defined by the 'Transition Speed' slider.

## Bonus features

-   [ ] User can see the border around the thumbnail in the Configuration Panel
highlighted when that thumbnail is displayed in the Animation Display panel.
-   [ ] User can dynamically add any number of thumbnails rather than being
restricted to just eight.
-   [ ] User can hear unique sounds associated with modifying thumbnails in the 
Configuration Panel.
-   [ ] User can see a transition type dropdown in the Configuration Panel to
define the transition effect between thumbnails in the Animation Display - 
ease, ease-in, ease-out, ease-in-out
-   [ ] User can drag and drop thumbnails to reorder them
-   [ ] User can save the animation as a `.gif` file.

## Useful links and resources

- [How to Make Flip Book Animation](https://www.youtube.com/watch?v=Njl-uqnmBGA)
- [CSS Animation (MDN)](https://developer.mozilla.org/en-US/docs/Web/CSS/animation)
- [Using CSS Transitions (MDN)](https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_Transitions/Using_CSS_transitions)
- [CSS Transition (MDN)](https://developer.mozilla.org/en-US/docs/Web/CSS/transition)

## Example projects

[FlipAnim](http://flipanim.com/)

### 8. 인출 체크포인트

- [ ] ‘Flip Art — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Flip Art — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Flip Art — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/Flip-Art-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/Flip-Art-App.md

---

## GitHub Status — 설계 요구사항

- **ID**: `os.github-status-설계-요구사항-71nz` · **난이도**: ★★★★☆ · **빈출**: 1/5 · **품질**: imported
- **English**: GitHub Status, GitHub Status

### 1. 한 줄 핵심 정의

Web apps acquire data in many ways. Through user input in web pages, through API's to backend systems, from files and databases, and sometimes by "scraping" websites. The objective of the GitHub Status app is to introduce you to one way to scrape information from another web site.

### 2. 왜 필요한가

‘GitHub Status — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/GitHub-Status-App.md` 원문 “GitHub Status”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# GitHub Status

**Tier:** 1-Beginner

Web apps acquire data in many ways. Through user input in web pages, through
API's to backend systems, from files and databases, and sometimes by "scraping"
websites. The objective of the GitHub Status app is to introduce you to one
way to scrape information from another web site.

GitHub Status uses the NPM Request package to retrieve the current GitHub site
status from the [GitHub Status](https://www.githubstatus.com/) web site. The
Request package allows websites to be retrieved not to a browser window, but
as a JSON document that can be readily accessed by your code.

Although this application specification relies heavily on Javascript, feel free
to develop it using your language of choice!

## User Stories

-   [ ] User can see the current status for GitHub Git operations, API Requests,
Operational Issues, PRs, Dashboard, & Projects, Operational Notifications,
Operational Gists, and Operational GitHub Pages as a list in the main app
window.
-   [ ] User can retrieve the most recent status from the GitHub Status web
site by clicking a 'Get Status' button.

## Bonus features

-   [ ] User can see any of the GitHub components that are not in 'Operational'
status highlighted by a different color, background animation, or any other
technique to make it stand out. Use your imagination!

## Useful links and resources

- [Web Scraping (Wikipedia)](https://en.wikipedia.org/wiki/Web_scraping)
- [NPM Request](https://www.npmjs.com/package/request)
- [Javascript JSON (MDN)](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/JSON)
- [Javascript Object Notation](https://json.org/)
- Hint! You can use the following code to display the JSON for the GitHub Status
web site page from the command line command `node ghstatus`. You can use this 
output to determine which JSON element contain the status information you'll 
need to develop this app.
```
ghstatus.js

const request = require('request');
request('https://www.githubstatus.com/',  { json: true }, (err, res, body) => {  
    console.log(body);
});
```

## Example projects

- [Peter Luczynski's example](https://peterluczynski.github.io/github-status/)
- [Diogo Moreira's example](https://diogomoreira.github.io/github-status/)

### 5. 코드 예시

```
ghstatus.js

const request = require('request');
request('https://www.githubstatus.com/',  { json: true }, (err, res, body) => {  
    console.log(body);
});
```

### 8. 인출 체크포인트

- [ ] ‘GitHub Status — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘GitHub Status — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘GitHub Status — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/GitHub-Status-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/GitHub-Status-App.md

---

## GitHub Timeline — 설계 요구사항

- **ID**: `os.github-timeline-설계-요구사항-jdd0` · **난이도**: ★★★★☆ · **빈출**: 1/5 · **품질**: imported
- **English**: GitHub Timeline, GitHub Timeline

### 1. 한 줄 핵심 정의

API's and graphical representation of information are hallmarks of modern web applications. GitHub Timeline combines the two to create a visual history of a users GitHub activity.

### 2. 왜 필요한가

‘GitHub Timeline — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/3-Advanced/GitHub-Timeline-App.md` 원문 “GitHub Timeline”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# GitHub Timeline

**Tier:** 3-Advanced

API's and graphical representation of information are hallmarks of modern
web applications. GitHub Timeline combines the two to create a visual history
of a users GitHub activity.

The goal of GitHup Timeline is accept a GitHub user name and produce a
timeline containing each repo and annotated with the repo names, the date
they were created, and their descriptions. The timeline should be one that
could be shared with a prospective employer. It should be easy to read and
make effective use of color and typography.

Only public GitHub repos should be displayed.

## User Stories

-   [ ] User can enter a GitHub user name
-   [ ] User can click a 'Generate' button to create and display the named
        users repo timeline
-   [ ] User can see a warning message if the GitHub user name is not a valid
        GitHub user name.

## Bonus features

-   [ ] User can see a summary of the number of repos tallied by the year they
        were created

## Useful links and resources

GitHub offers two API's you may use to access repo data. You may also choose
to use an NPM package to access the GitHub API.

Documentation for the GitHub API can be found at:

-   [GitHub REST API V3](https://developer.github.com/v3/)
-   [GitHub GraphQL API V4](https://developer.github.com/v4/)

Sample code showing how to use the GitHub API's are:

-   [GitHub REST API client for JavaScript ](https://github.com/octokit/rest.js/)
-   [GitHub GraphQL API client for browsers and Node](https://github.com/octokit/graphql.js)

You can use this CURL command to see the JSON returned by the V3 REST API for
your repos:

```
curl -u "user-id" https://api.github.com/users/user-id/repos
```

## Example projects

-   [CSS Timeline](https://codepen.io/NilsWe/pen/FemfK)
-   [Building a Vertical Timeline With CSS and a Touch of JavaScript](https://codepen.io/tutsplus/pen/QNeJgR)

### 5. 코드 예시

```
curl -u "user-id" https://api.github.com/users/user-id/repos
```

### 8. 인출 체크포인트

- [ ] ‘GitHub Timeline — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘GitHub Timeline — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘GitHub Timeline — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/3-Advanced/GitHub-Timeline-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/3-Advanced/GitHub-Timeline-App.md

---

## GitTweet — 설계 요구사항

- **ID**: `os.gittweet-설계-요구사항-1gzm` · **난이도**: ★★★★☆ · **빈출**: 1/5 · **품질**: imported
- **English**: GitTweet, GitTweet

### 1. 한 줄 핵심 정의

In the GitHub Timeline app you used GitHub's API to create a timeline of your repos. What could be more powerful that using an API such as this? Why using two API's, of course.

### 2. 왜 필요한가

‘GitTweet — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/3-Advanced/GitTweet-App.md` 원문 “GitTweet”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# GitTweet

**Tier:** 3-Advanced

In the [GitHub Timeline](./GitHub-Timeline-App.md) app you used GitHub's API to
create a timeline of your repos. What could be more powerful that using an API
such as this? Why using two API's, of course.

The goal of GitTweet is to create a GitHub app to tweet when a pull request
is created for one of your repos. 

## User Stories

-   [ ] User can see an input area tabular display prepopulated with rows for 
each of the GitHub repos she owns and a selection checkbox next to each repo 
name, a single input date field, and a 'Scan' button.
-   [ ] User can click the checkboxes in the repo list to select or deselect
repos for processing.
-   [ ] User can enter a date into the date field. This defines the point after
which any new PR requests will be tweeted.
-   [ ] User can click the 'Scan' button to identify repos that have had a new
PR created that has not been previously tweeted. In other words. Consecutively
entering the same date to scan from should only generate tweets for PR's that
have not yet been tweeted.
-   [ ] User can see an error message if no date was entered, if it is not a
valid date, or if it is a future date.
-   [ ] User can see repos highlighted if a tweet will be generated for them
and the 'Scan' button will change to 'Tweet'.
-   [ ] User may deselect a repo by clicking on its checkbox. Doing this will
change the button back to 'Scan' and clicking it will repeat the search for
repos that have had new PR's (not yet tweeted) created since the scan date 
entered by the user.
-   [ ] User may enter an new scan date at this point which also changes the
button back to 'Scan'.
-   [ ] User may click the 'Tweet' button to send a tweet bearing the following
message - `Pull Requst #<pr-number> created for repo <repo name> - <repo description>`.
-   [ ] User can see this tweet send from her Twitter account.

## Bonus features

-   [ ] User does not need to manually enter a scan date. If omitted the scan
will resume from the last scan date which must persist across sessions.
-   [ ] User may enter a custom tweet message
-   [ ] User repo selections will persist across sessions so they do not have 
to be reselected each time.

## Useful links and resources

- [Twitter Developer Docs](https://developer.twitter.com/en.html)
- [GitHub Apps](https://developer.github.com/apps//)
- GitHub offers two API's you may use to access repo data. You may also choose
  to use an NPM package to access the GitHub API. Documentation for the GitHub 
  API can be found at:

  -   [GitHub REST API V3](https://developer.github.com/v3/)
  -   [GitHub GraphQL API V4](https://developer.github.com/v4/)

  Sample code showing how to use the GitHub API's are:

  -   [GitHub REST API client for JavaScript ](https://github.com/octokit/rest.js/)
  -   [GitHub GraphQL API client for browsers and Node](https://github.com/octokit/graphql.js)

  You can use this CURL command to see the JSON returned by the V3 REST API for
  your repos:

  ```
  curl -u "user-id" https://api.github.com/users/user-id/repos
  ```

## Example projects

[Zapier GitHub Integration](https://zapier.com/apps/github/integrations/twitter)

### 5. 코드 예시

```
  curl -u "user-id" https://api.github.com/users/user-id/repos
```

### 8. 인출 체크포인트

- [ ] ‘GitTweet — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘GitTweet — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘GitTweet — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/3-Advanced/GitTweet-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/3-Advanced/GitTweet-App.md

---

## Timezone Slackbot - TZ — 설계 요구사항

- **ID**: `os.timezone-slackbot-tz-설계-요구사항-w2ce` · **난이도**: ★★★★☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Timezone Slackbot, Timezone Slackbot

### 1. 한 줄 핵심 정의

Team members often need to find out each others timezone as the first step in finding times for meetings and pair programming sessions. To help with this the Timezone Slack bot accepts as list of Slack user names and displays the the timezone for each user in a stacked format as follows:

### 2. 왜 필요한가

‘Timezone Slackbot - TZ — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/Timezone-Slackbot.md` 원문 “Timezone Slackbot - TZ”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Timezone Slackbot - TZ

**Tier:** 2-Intermediate

Team members often need to find out each others timezone as the first step
in finding times for meetings and pair programming sessions. To help with this
the Timezone Slack bot accepts as list of Slack user names and displays the
the timezone for each user in a stacked format as follows:

```
      -12 -11 -10 -9 -8 -7 -6 -5 -4 -3 -2 -1 0 +1 +2 +3 +4 +5 +6 +7 +8 +9 +10 +11 +12 +13 +14
Fred                           X
Nisha                                                       X
Ming                                                              X
  .
  .
  .
```

Note that this format is provided for descriptive purposes only. When
implemented a more pleasing and user-friendly format may be used.

## User Stories

-   [ ] User can enter `/tz <user-name> <user-name>...<user-name>` to display tabular representation showing each users timezone
-   [ ] User can see information displayed using alternate row colors to increase clarity and readability

## Bonus features

-   [ ] User can see the persons timezone displayed next to their name. For example, 'IST' for India Standard Time

## Useful links and resources

More information about timezones can be found [here](https://www.timeanddate.com/time/current-number-time-zones.html)

## Example projects

[Quickly Determine What Country and Time Zone Your Coworkers Are in This Week Using This Tool](https://lifehacker.com/quickly-determine-what-country-and-time-zone-your-cowor-1833011887)

### 5. 코드 예시

```
      -12 -11 -10 -9 -8 -7 -6 -5 -4 -3 -2 -1 0 +1 +2 +3 +4 +5 +6 +7 +8 +9 +10 +11 +12 +13 +14
Fred                           X
Nisha                                                       X
Ming                                                              X
  .
  .
  .
```

### 8. 인출 체크포인트

- [ ] ‘Timezone Slackbot - TZ — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Timezone Slackbot - TZ — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Timezone Slackbot - TZ — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/Timezone-Slackbot.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/Timezone-Slackbot.md

---

## Charity Finder — 설계 요구사항

- **ID**: `os.charity-finder-설계-요구사항-2s9o` · **난이도**: ★★★★★ · **빈출**: 1/5 · **품질**: imported
- **English**: Charity Finder, Charity Finder

### 1. 한 줄 핵심 정의

With the Charity Finder app you'll not only get to refine your Web Developer skills, but you will also have an opportunity to see how you can do good. The objective of this app is to utilize the Global Giving organizations API to provide your users with a list of global charities they can search to find a charity that matches their philanthropic interests.

### 2. 왜 필요한가

‘Charity Finder — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/Charity-Finder-App.md` 원문 “Charity Finder”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Charity Finder

**Tier:** 2-Intermediate

With the Charity Finder app you'll not only get to refine your Web Developer
skills, but you will also have an opportunity to see how you can do good. The
objective of this app is to utilize the [Global Giving](https://www.globalgiving.org/) organizations API to provide your users with a list of global charities they
can search to find a charity that matches their philanthropic interests.

### Constraints
- Since the app is asking the user to choose and contribute to a charitable
cause it's important that the presentation of information be clear and concise.
Just as important is the need for the UI/UX to be polished and engaging to use.

   Although this is true of all apps, its even more the case here since each
user that abandons the site represents the loss of an opportunity to do good
(see ['What is Web Site Conversion?](##useful-links-and-resources)) below.

## User Stories

-   [ ] User can see a page heading containing the application name.
-   [ ] User can see an overview of what the app is intended for in 'splash'
page format.
-   [ ] User can see a search area containing an set of drop down boxes that
allow the user to specify search criteria for charitable organizations
including:
    - Organization name
    - Organizations home country
    - Countries the organization serves
-   [ ] User can see a 'Search' button
-   [ ] User can click on the 'Search' button to display information cards
for the matching organizations in a search results area.
-   [ ] User can see organization information cards in the search results area
containing:
    - ID
    - Name
    - Address
    - Logo
-   [ ] User can click the logo in the organizations information card to open a
new window to that organizations home page.
-   [ ] User can see a page footer with links to your GitHub and social media
accounts including social media icons (like the Twitter icon).

## Bonus features

-   [ ] User can see a search dropdown for themes the charity focuses on.
-   [ ] User can select multiple options in the search dropdowns.
-   [ ] User can see a project link (e.g. 'PROJECT') on the organization
information card.
-   [ ] User can click on the project link to display a page with information
describing the Global Giving project the organization is associated with.
Hint: examine the structure of the JSON returned from the API to understand
the relationship between projects and organizations.

## Useful links and resources

- [What is Web Site Conversion?](https://www.marketing91.com/what-is-website-conversion/)
- [Global Giving API](https://www.globalgiving.org/api/)
- Sample XML for a project returned through the API:
```
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<projects numberFound="26842">
    <hasNext>true</hasNext>
    <nextProjectId>367</nextProjectId>
    <project>
        <active>false</active>
        <activities>To fund the training of health professionals including nurses, psychologists, and social workers, and buy medicine and equipment.</activities>
        <additionalDocumentation>https://www.globalgiving.org/pfil/359/projdoc.doc</additionalDocumentation>
        <approvedDate>2004-06-01T12:43:27-04:00</approvedDate>
        <contactAddress>28 Pine Street</contactAddress>
        <contactCity>Mechanic Falls</contactCity>
        <contactCountry>United States</contactCountry>
        <contactPostal>04256</contactPostal>
        <contactState>Maine</contactState>
        <contactUrl>http://groups.yahoo.com/group/FOCUSonCambodia</contactUrl>
        <country>Cambodia</country>
        <funding>8239.33</funding>
        <goal>55000.00</goal>
        <id>359</id>
        <image id="0">
            <imagelink size="small">
                <url>https://www.globalgiving.org/pfil/359/pict_grid1.jpg</url>
            </imagelink>
            <imagelink size="thumbnail">
                <url>https://www.globalgiving.org/pfil/359/pict_thumbnail.jpg</url>
            </imagelink>
            <imagelink size="medium">
                <url>https://www.globalgiving.org/pfil/359/pict_med.jpg</url>
            </imagelink>
            <imagelink size="large">
                <url>https://www.globalgiving.org/pfil/359/pict_grid7.jpg</url>
            </imagelink>
            <imagelink size="extraLarge">
                <url>https://www.globalgiving.org/pfil/359/pict_large.jpg</url>
            </imagelink>
            <imagelink size="original">
                <url>https://www.globalgiving.org/pfil/359/pict_original.jpg</url>
            </imagelink>
            <title>Improving the Health of Children in Cambodia</title>
        </image>
        <imageGallerySize>1</imageGallerySize>
        <imageLink>https://www.globalgiving.org/pfil/359/pict.jpg</imageLink>
        <iso3166CountryCode>KH</iso3166CountryCode>
        <longTermImpact>This project will help improve the mental and physical health of orphaned children in Cambodia.  This project will also ensure the sustainability of the Nutrition Center in Child Mental Health Center.</longTermImpact>
        <need>Our beneficiaries will be orphaned children suffering from AIDS/HIV and other diseases and children with mental health problems whose parents do not know how to cope because they were deprived of family experiences by the forced separations of the Pol Pot regime. At the Nutrition Center in Phnom Penh, we will help urban orphans from brothels and hospitals that have abandoned them. At the Child Mental Health Center, we will help families, largely the working poor, from all over Cambodia.</need>
        <numberOfDonations>102</numberOfDonations>
        <organization>
            <activeProjects>0</activeProjects>
            <addressLine1>1062 Lewiston Road</addressLine1>
            <addressLine2></addressLine2>
            <bridgeId>5824171103</bridgeId>
            <city>New Gloucester</city>
            <countries>
                <country>
                    <iso3166CountryCode>KH</iso3166CountryCode>
                    <name>Cambodia</name>
                </country>
            </countries>
            <country>United States</country>
            <id>10</id>
            <iso3166CountryCode>US</iso3166CountryCode>
            <mission>The mission of FOCUS is to pursue humanitarian programs that include medical aid, school construction and supplies, distribution of rice and rice seeds, road improvements, agricultural improvements, fish farms, basic housing, hospital restoration, school scholarships, and loans for infrastructure improvements. We want to help disadvantaged youth and their families, if they have any, in a country where the infrastructure is still weak due to Khmer Rouge depredations.</mission>
            <name>Friends of Cambodia in the U.S.  (FOCUS)</name>
            <postal>4260</postal>
            <state>Maine</state>
            <themes>
                <theme>
                    <id>health</id>
                    <name>Health</name>
                </theme>
            </themes>
            <totalProjects>2</totalProjects>
            <url></url>
        </organization>
        <progressReportLink>https://www.globalgiving.org/projects/educating-children-of-cambodia/updates/</progressReportLink>
        <projectLink>https://www.globalgiving.org/projects/educating-children-of-cambodia/</projectLink>
        <region>Asia and Oceania</region>
        <remaining>46760.67</remaining>
        <status>funded</status>
        <summary>To help abandoned children, many afflicted with HIV/AIDS, and children with mental health problems. We want to address lack of food, medicine and staff training.</summary>
        <themeName>Health</themeName>
        <title>Improving the Health of Children in Cambodia</title>
        <type>project</type>
    </project>
</projects>
```

## Example projects

[Playing with card layout](https://codepen.io/bradjdouglas/pen/xOZJRz)

### 5. 코드 예시

```
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<projects numberFound="26842">
    <hasNext>true</hasNext>
    <nextProjectId>367</nextProjectId>
    <project>
        <active>false</active>
        <activities>To fund the training of health professionals including nurses, psychologists, and social workers, and buy medicine and equipment.</activities>
        <additionalDocumentation>https://www.globalgiving.org/pfil/359/projdoc.doc</additionalDocumentation>
        <approvedDate>2004-06-01T12:43:27-04:00</approvedDate>
        <contactAddress>28 Pine Street</contactAddress>
        <contactCity>Mechanic Falls</contactCity>
        <contactCountry>United States</contactCountry>
        <contactPostal>04256</contactPostal>
        <contactState>Maine</contactState>
        <contactUrl>http://groups.yahoo.com/group/FOCUSonCambodia</contactUrl>
        <country>Cambodia</country>
        <funding>8239.33</funding>
        <goal>55000.00</goal>
        <id>359</id>
        <image id="0">
            <imagelink size="small">
                <url>https://www.globalgiving.org/pfil/359/pict_grid1.jpg</url>
            </imagelink>
            <imagelink size="thumbnail">
                <url>https://www.globalgiving.org/pfil/359/pict_thumbnail.jpg</url>
            </imagelink>
            <imagelink size="medium">
                <url>https://www.globalgiving.org/pfil/359/pict_med.jpg</url>
            </imagelink>
            <imagelink size="large">
                <url>https://www.globalgiving.org/pfil/359/pict_grid7.jpg</url>
            </imagelink>
            <imagelink size="extraLarge">
                <url>https://www.globalgiving.org/pfil/359/pict_large.jpg</url>
            </imagelink>
            <imagelink size="original">
                <url>https://www.globalgiving.org/pfil/359/pict_original.jpg</url>
            </imagelink>
            <title>Improving the Health of Children in Cambodia</title>
        </image>
        <imageGallerySize>1</imageGallerySize>
        <imageLink>https://www.globalgiving.org/pfil/359/pict.jpg</imageLink>
        <iso3166CountryCode>KH</iso3166CountryCode>
        <longTermImpact>This project will help improve the mental and physical health of orphaned children in Cambodia.  This project will also ensure the sustainability of the Nutrition Center in Child Mental Health Center.</longTermImpact>
        <need>Our beneficiaries will be orphaned children suffering from AIDS/HIV and other diseases and children with mental health problems whose parents do not know how to cope because they were deprived of family experiences by the forced separations of the Pol Pot regime. At the Nutrition Center in Phnom Penh, we will help urban orphans from brothels and hospitals that have abandoned them. At the Child Mental Health Center, we will help families, largely the working poor, from all over Cambodia.</need>
        <numberOfDonations>102</numberOfDonations>
        <organization>
            <activeProjects>0</activeProjects>
            <addressLine1>1062 Lewiston Road</addressLine1>
            <addressLine2></addressLine2>
            <bridgeId>5824171103</bridgeId>
            <city>New Gloucester</city>
            <countries>
                <country>
                    <iso3166CountryCode>KH</iso3166CountryCode>
                    <name>Cambodia</name>
                </country>
            </countries>
            <country>United States</country>
            <id>10</id>
            <iso3166CountryCode>US</iso3166CountryCode>
            <mission>The mission of FOCUS is to pursue humanitarian programs that include medical aid, school construction and supplies, distribution of rice and rice seeds, road improvements, agricultural improvements, fish farms, basic housing, hospital restoration, school scholarships, and loans for infrastructure improvements. We want to help disadvantaged youth and their families, if they have any, in a country where the infrastructure is still weak due to Khmer Rouge depredations.</mission>
            <name>Friends of Cambodia in the U.S.  (FOCUS)</name>
            <postal>4260</postal>
            <state>Maine</state>
            <themes>
                <theme>
                    <id>health</id>
                    <name>Health</name>
                </theme>
            </themes>
            <totalProjects>2</totalProjects>
            <url></url>
        </organization>
        <progressReportLink>https://www.globalgiving.org/projects/educating-children-of-cambodia/updates/</progressReportLink>
        <projectLink>https://www.globalgiving.org/projects/educating-children-of-cambodia/</projectLink>
        <region>Asia and Oceania</region>
        <remaining>46760.67</remaining>
        <status>funded</status>
        <summary>To help abandoned children, many afflicted with HIV/AIDS, and children with mental health problems. We want to address lack of food, medicine and staff training.</summary>
        <themeName>Health</themeName>
        <title>Improving the Health of Children in Cambodia</title>
        <type>project</type>
    </project>
</projects>
```

### 8. 인출 체크포인트

- [ ] ‘Charity Finder — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Charity Finder — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Charity Finder — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/Charity-Finder-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/Charity-Finder-App.md

---

## IOT Mailbox Simulator — 설계 요구사항

- **ID**: `os.iot-mailbox-simulator-설계-요구사항-61oz` · **난이도**: ★★★★★ · **빈출**: 1/5 · **품질**: imported
- **English**: IOT Mailbox Simulator, IOT Mailbox Simulator

### 1. 한 줄 핵심 정의

The objective of the IOT Mailbox Simulator is to mimic how an Internet of Things (IOT) enabled physical mailbox might be used to notify you when "snail" mail has arrived. In doing so it will provide you with experience using callbacks to communicate state between different components of an app that are dependent on one another.

### 2. 왜 필요한가

‘IOT Mailbox Simulator — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/IOT-Mailbox-App.md` 원문 “IOT Mailbox Simulator”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# IOT Mailbox Simulator

**Tier:** 1-Beginner

The objective of the IOT Mailbox Simulator is to mimic how an Internet of Things
(IOT) enabled physical mailbox might be used to notify you when "snail" mail 
has arrived. In doing so it will provide you with experience using callbacks
to communicate state between different components of an app that are dependent
on one another.

### Requirements & Constraints

- Even though this app is specified using Javascript concepts and terminology
you are free to implement it in the language of your choice. 

- The following Javascript class is provided to start and stop the monitoring
process, and to signal the app web page with the state of the mailbox door
(open or closed) at preset intervals. Keep in mind that the interval you specify
shouldn't exceed the time it normally takes to open or close the door or you
might miss a delivery!
```
/**
 * Monitor the light levels inside an IOT enabled snail mailbox to detect
 * when the mailbox door has been opened and closed.
 * @class IOTMailbox
 */
class IOTMailbox {
  /**
   * Creates an instance of IOTMailbox.
   * @param {number} [signalInterval=500] Timer interval for checking mailbox status.
   * @param {function} signalCallback Function to invoke when the timer interval expires.
   * @memberof IOTMailbox
   */
  constructor(signalInterval = 500, signalCallback) {
    this.signalInterval = signalInterval;
    this.signalCallback = signalCallback;
    this.intervalID = null;
    this.lastLightLevel = 0;
  }

  /**
   * Start monitoring of the mailbox and invoke the caller specified callback
   * function when the interval expires.
   * @memberof IOTMailbox
   */
  startMonitoring = () => {
    console.log(`Starting monitoring of mailbox...`);
    this.intervalID = window.setInterval(this.signalStateChange, this.signalInterval);
  }

  /**
   * Stop monitoring the mailbox status
   * @memberof IOTMailbox
   */
  stopMonitoring = () => {
    if (this.intervalID === null) return;
    window.clearInterval(this.intervalID);
    this.intervalID = null;
    console.log(`Mailbox monitoring stopped...`);
  }

  /**
   * Pass the current light level inside the mailbox to the users callback
   * function. The positive light levels indicate the door is open while 
   * negative levels indicate it is closed. Depending on the sampling interval 
   * the mailbox door could be in any postion from fully closed to fully open. 
   * This means the light level varies from interval-to-interval.
   * @memberof IOTMailbox
   */
  signalStateChange = () => {
    const lightLevel = this.lastLightLevel >= 0 
      ? Math.random().toFixed(2) * -1 
      : Math.random().toFixed(2);
    console.log(`Mailbox state changed - lightLevel: ${lightLevel}`);
    this.signalCallback(this.lightLevel);
    this.lastLightLevel = lightLevel;
  }
};
```

## User Stories

-   [ ] User can see a web page containing a control panel containing three
buttons - 'Start Monitoring', 'Stop Monitoring', and 'Reset'.
-   [ ] User can see a notification panel where the mailbox status will be posted.
-   [ ] User can see a scrollable log panel where execution details describing 
the apps operation and interface with the IOTMailbox instance will be posted.
-   [ ] User can click the 'Start Monitoring' button to begin receiving state
notifications from the mailbox.
-   [ ] User can see a message added to the log panel when monitoring starts.
-   [ ] User can see a message added to the log panel for light level passed
through the callback function. This should include the numerical light level
and whether the door is open or closed.
-   [ ] User can see a message added to the notification panel when the door has
been opened.
-   [ ] User can click the 'Stop Monitoring' button to stop receiving state
notifications from the mailbox. 
-   [ ] User can see a message added to the log panel when monitoring stops.

## Bonus features

-   [ ] User can see the 'Start Monitoring' button disabled until monitoring is
stopped.
-   [ ] User can see the 'Stop Monitoring' button disabled until monitoring is
started.
-   [ ] User can see an field in the control panel allowing the length of the
monitoring interval to be specified. 
-   [ ] User can see a message added to the notification panel if the door is
left open.
-   [ ] User can hear an audible alert when the door is opened.

## Useful links and resources

- [Snail Mail (Wikipedia)](https://en.wikipedia.org/wiki/Snail_mail)
- [Internet of Things (Wikipedia)](https://en.wikipedia.org/wiki/Internet_of_things)
- [IOT Mailbox: An Introduction](https://iotexpert.com/2018/08/13/iot-mailbox-an-introduction/)
- [What the Heck is a Callback?](https://codeburst.io/javascript-what-the-heck-is-a-callback-aba4da2deced)
- [window.setInterval (MDN)](https://developer.mozilla.org/en-US/docs/Web/API/WindowOrWorkerGlobalScope/setInterval)

## Example projects

N/a

### 5. 코드 예시

```
/**
 * Monitor the light levels inside an IOT enabled snail mailbox to detect
 * when the mailbox door has been opened and closed.
 * @class IOTMailbox
 */
class IOTMailbox {
  /**
   * Creates an instance of IOTMailbox.
   * @param {number} [signalInterval=500] Timer interval for checking mailbox status.
   * @param {function} signalCallback Function to invoke when the timer interval expires.
   * @memberof IOTMailbox
   */
  constructor(signalInterval = 500, signalCallback) {
    this.signalInterval = signalInterval;
    this.signalCallback = signalCallback;
    this.intervalID = null;
    this.lastLightLevel = 0;
  }

  /**
   * Start monitoring of the mailbox and invoke the caller specified callback
   * function when the interval expires.
   * @memberof IOTMailbox
   */
  startMonitoring = () => {
    console.log(`Starting monitoring of mailbox...`);
    this.intervalID = window.setInterval(this.signalStateChange, this.signalInterval);
  }

  /**
   * Stop monitoring the mailbox status
   * @memberof IOTMailbox
   */
  stopMonitoring = () => {
    if (this.intervalID === null) return;
    window.clearInterval(this.intervalID);
    this.intervalID = null;
    console.log(`Mailbox monitoring stopped...`);
  }

  /**
   * Pass the current light level inside the mailbox to the users callback
   * function. The positive light levels indicate the door is open while 
   * negative levels indicate it is closed. Depending on the sampling interval 
   * the mailbox door could be in any postion from fully closed to fully open. 
   * This means the light level varies from interval-to-interval.
   * @memberof IOTMailbox
   */
  signalStateChange = () => {
    const lightLevel = this.lastLightLevel >= 0 
      ? Math.random().toFixed(2) * -1 
      : Math.random().toFixed(2);
    console.log(`Mailbox state changed - lightLevel: ${lightLevel}`);
    this.signalCallback(this.lightLevel);
    this.lastLightLevel = lightLevel;
  }
};
```

### 8. 인출 체크포인트

- [ ] ‘IOT Mailbox Simulator — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘IOT Mailbox Simulator — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘IOT Mailbox Simulator — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/IOT-Mailbox-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/IOT-Mailbox-App.md

---

## Podcast Directory — 설계 요구사항

- **ID**: `os.podcast-directory-설계-요구사항-138c` · **난이도**: ★★★★★ · **빈출**: 1/5 · **품질**: imported
- **English**: Podcast Directory, Podcast Directory

### 1. 한 줄 핵심 정의

In the GitHub Status app you learned how to use the Request package to scrape information from a web page. The Podcast Directory continues this process and introduces you to another web scraping package - Puppeteer.

### 2. 왜 필요한가

‘Podcast Directory — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/Podcast-Directory-App.md` 원문 “Podcast Directory”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Podcast Directory

**Tier:** 2-Intermediate

In the [GitHub Status](../1-Beginner/GitHub-Status-App.md) app you learned how to use the
Request package to scrape information from a web page. The Podcast Directory
continues this process and introduces you to another web scraping package - 
[Puppeteer](https://github.com/GoogleChrome/puppeteer).

Although Request is a useful  package it isn't built specifically for web
scraping like Puppeteer. As you gain experience with web scraping you'll find
that there are web sites and applications where web scraping is made easier
by using a tool like Puppeteer that is specifically built for scaping.

It is important to note that while web scraping has its place, the use of
an API or a data source such as a file or database is always preferable to 
scraping information from a page. The reason being that even minor changes to
page styling can render your web scraper inoperable. For example, the change
of a CSS class name your scraping logic is dependent on.

The goal of the Podcast Directory app is to pull the most recent episodes of 
the [Javascript Jabber](https://www.podbean.com/podcast-detail/d4un8-57595/JavaScript-Jabber-Podcast)
and [Techpoint Charlie](https://www.podbean.com/podcast-detail/k76vd-8adc7/Techpoint-Charlie-Podcast)
podcasts from [Podbean](https://www.podbean.com) and create a new page that
creates a combined list of episodes, sorted by broadcast date.

## User Stories

-   [ ] User can see a table of podcast episodes
-   [ ] User can see rows in this table showing a clickable episode icon, the
title of the episode, and the date it was originally broadcast.
-   [ ] User can scroll through the list
-   [ ] User can click on the episode icon to display that episodes page on
the Podbean web site.

## Bonus features

-   [ ] User can see rows in the episode table have alternating background
colors.
-   [ ] User can see a summary above the episode table showing the number
of episodes for each podcast.
-   [ ] User can see a clickable checkbox next to each podcast name in the
summary above the episode table.
-   [ ] User can click the radio button next to the podcast name to include
episodes for that podcast in the episode table.

## Useful links and resources

- [Puppeteer](https://github.com/GoogleChrome/puppeteer)
- [Web Scraping with a Headless Browser: A Puppeteer Tutorial](https://www.toptal.com/puppeteer/headless-browser-puppeteer-tutorial)
- [querySelectorAll](https://developer.mozilla.org/en-US/docs/Web/API/ParentNode/querySelectorAll)
- Hint! You can use the following code to help you get started with this
project. You can execute this using the  command line command `node puptest`.
```
// puptest.js
const puppeteer = require('puppeteer');

const run = async () => {
  return new Promise(async (resolve, reject) => {
    try {
      const browser = await puppeteer.launch();
      const page = await browser.newPage();
      await page.goto("https://www.podbean.com/podcast-detail/d4un8-57595/JavaScript-Jabber-Podcast");
      let episodeLinks = await page.evaluate(() => {
        return Array.from(document.querySelectorAll('a.title')).map((item) => ({
            url:  item.getAttribute('href'),
            text: item.innerText
          })
        );
      });
      browser.close();
      return resolve(episodeLinks);
    } catch (e) {
      return reject(e);
    }
  })
}

run()
.then(console.log)
.catch(console.error);
```
- When you have completed this project check out the advanced project
[MyPodcast Library](../3-Advanced/MyPodcast-Library-app.md)

## Example projects

N/a

### 5. 코드 예시

```
// puptest.js
const puppeteer = require('puppeteer');

const run = async () => {
  return new Promise(async (resolve, reject) => {
    try {
      const browser = await puppeteer.launch();
      const page = await browser.newPage();
      await page.goto("https://www.podbean.com/podcast-detail/d4un8-57595/JavaScript-Jabber-Podcast");
      let episodeLinks = await page.evaluate(() => {
        return Array.from(document.querySelectorAll('a.title')).map((item) => ({
            url:  item.getAttribute('href'),
            text: item.innerText
          })
        );
      });
      browser.close();
      return resolve(episodeLinks);
    } catch (e) {
      return reject(e);
    }
  })
}

run()
.then(console.log)
.catch(console.error);
```

### 8. 인출 체크포인트

- [ ] ‘Podcast Directory — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Podcast Directory — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Podcast Directory — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/Podcast-Directory-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/Podcast-Directory-App.md

---

## Your First DB App — 설계 요구사항

- **ID**: `os.your-first-db-app-설계-요구사항-1ena` · **난이도**: ★★★★★ · **빈출**: 1/5 · **품질**: imported
- **English**: Your First, App

### 1. 한 줄 핵심 정의

Understanding database concepts and how to use them in your applications is knowledge all developers need to acquire. The objective of Your First DB App is to provide a gentle introduction to database concepts and learning one use case for databases in a frontend app.

### 2. 왜 필요한가

‘Your First DB App — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/First-DB-App.md` 원문 “Your First DB App”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Your First DB App

**Tier:** 1-Beginner

Understanding database concepts and how to use them in your applications is
knowledge all developers need to acquire. The objective of Your First DB App
is to provide a gentle introduction to database concepts and learning one
use case for databases in a frontend app.

So, did you know that modern browsers have a database management system
built into them? IndexedDB is built into most modern browsers and provides
developers with basic database features, transaction support, and client-side
cross-session persistance.

### Requirements & Constraints

- The primary use case for a browser based database is to maintain state or
status information that needs to persist across sessions, or as a work area
for temporary data. For example, data retrieved from a server that must be
reformatted or cleansed before it's presented to the user.

- It is important to keep in mind that since the client-side browser
environment cannot be secured you should not maintain any confidential or
personal identifying information (PII) in a browser based database.

- The following Javascript class is provided with the functionality to allow
your app to initially populate and clear the database from the browser so you
can test the query logic you'll be adding. You'll be required to hook up 
buttons on the web page you build to the `clearDB` and `loadDB` functions, and
to write your own `queryDB` handler to connect to the `Query DB` button. You'll
also need to add a `queryAllRows` function to the Customer class.
```js
class Customer {
  constructor(dbName) {
    this.dbName = dbName;
    if (!window.indexedDB) {
      window.alert("Your browser doesn't support a stable version of IndexedDB. \
        Such and such feature will not be available.");
    }
  }

  /**
   * Remove all rows from the database
   * @memberof Customer
   */
  removeAllRows = () => {
    const request = indexedDB.open(this.dbName, 1);

    request.onerror = (event) => {
      console.log('removeAllRows - Database error: ', event.target.error.code,
        " - ", event.target.error.message);
    };

    request.onsuccess = (event) => {
      console.log('Deleting all customers...');
      const db = event.target.result;
      const txn = db.transaction('customers', 'readwrite');
      txn.onerror = (event) => {
        console.log('removeAllRows - Txn error: ', event.target.error.code,
          " - ", event.target.error.message);
      };
      txn.oncomplete = (event) => {
        console.log('All rows removed!');
      };
      const objectStore = txn.objectStore('customers');
      const getAllKeysRequest = objectStore.getAllKeys();
      getAllKeysRequest.onsuccess = (event) => {
        getAllKeysRequest.result.forEach(key => {
          objectStore.delete(key);
        });
      }
    }
  }

  /**
   * Populate the Customer database with an initial set of customer data
   * @param {[object]} customerData Data to add
   * @memberof Customer
   */
  initialLoad = (customerData) => {
    const request = indexedDB.open(this.dbName, 1);

    request.onerror = (event) => {
      console.log('initialLoad - Database error: ', event.target.error.code,
        " - ", event.target.error.message);
    };

    request.onupgradeneeded = (event) => {
      console.log('Populating customers...');
      const db = event.target.result;
      const objectStore = db.createObjectStore('customers', { keyPath: 'userid' });
      objectStore.onerror = (event) => {
        console.log('initialLoad - objectStore error: ', event.target.error.code,
          " - ", event.target.error.message);
      };

      // Create an index to search customers by name and email
      objectStore.createIndex('name', 'name', { unique: false });
      objectStore.createIndex('email', 'email', { unique: true });

      // Populate the database with the initial set of rows
      customerData.forEach(function(customer) {
        objectStore.put(customer);
      });
      db.close();
    };
  }
}

// Web page event handlers
const DBNAME = 'customer_db';

/**
 * Clear all customer data from the database
 */
const clearDB = () => {
  console.log('Delete all rows from the Customers database');
  let customer = new Customer(DBNAME);
  customer.removeAllRows();
}

/**
 * Add customer data to the database
 */
const loadDB = () => {
  console.log('Load the Customers database');

  // Customers to add to initially populate the database with
  const customerData = [
    { userid: '444', name: 'Bill', email: 'bill@company.com' },
    { userid: '555', name: 'Donna', email: 'donna@home.org' }
  ];
  let customer = new Customer(DBNAME);
  customer.initialLoad(customerData);
}
```


## User Stories

-   [ ] User can see a web page containing a control panel containing three
buttons - 'Load DB', 'Query DB', and 'Clear DB'.
-   [ ] User can see a notification panel where status messages will be posted.
-   [ ] User can see a scrollable log panel where execution details describing 
the apps operation and interface with the Customer instance will be posted. 
-   [ ] User can see a running history of notification panel messages in the log
panel.
-   [ ] User can see a scrollable query results area where retrieved customer
data will be displayed.
-   [ ] User can click the 'Load DB' button to populate the database with data.
The 'Load DB' button in your UI should be hooked to the `loadDB` event handler
that's provided. 
-   [ ] User can see a message displayed in the notification panel when the 
data load operation starts and ends.
-   [ ] User can click the 'Query DB' button to list all customers in the query 
results area. The 'Query DB' button in your UI should be hooked to a `queryDB`
event handler you will add to the program.
-   [ ] User can see a message in the notification panel when the query starts
and ends.
-   [ ] User can see a message in the query results area if there are no rows
to display.
-   [ ] User can click on the 'Clear DB' button to remove all rows from the 
database. The 'Clear DB' button in your UI should be hooked to the `clearDB` 
event handler that's provided.
-   [ ] User can see a message in the notification panel when the clear
operation starts and ends.

## Bonus features

-   [ ] User can see buttons enabled and disabled according to the following
table.

    | State               | Load DB  | Query DB | Clear DB |
    |---------------------|----------|----------|----------|
    | Initial App display | enabled  | enabled  | disabled |
    | Load DB clicked     | disabled | enabled  | enabled  |
    | Query DB clicked    | disabled | enabled  | enabled  |
    | Clear DB clicked    | enabled  | enabled  | disabled |
    
-   [ ] User can see additional Customer data fields added to those included
in the code provided. Developer should add date of last order and total sales
for the year.
-   [ ] Developer should conduct a retrospection on this project:
    - What use cases can you see for using IndexedDB in your frontend apps?
    - What advantages and disadvantages can you see over using a file or 
    local storage?
    - In general, what criteria might you use to determine if IndexedDB is right
    for your app. (Hint: 100% yes or no is not a valid answer).


## Useful links and resources

- [IndexedDB Concepts (MDN)](http://tinyw.in/7TIr)
- [Using IndexedDB (MDN)](http://tinyw.in/w6k0)
- [IndexedDB API (MDN)](http://tinyw.in/GqnF)
- [IndexedDB Browser Support](https://caniuse.com/#feat=indexeddb)

## Example projects

- N/a

### 4. 비교와 트레이드오프

| State               | Load DB  | Query DB | Clear DB |
    |---------------------|----------|----------|----------|
    | Initial App display | enabled  | enabled  | disabled |
    | Load DB clicked     | disabled | enabled  | enabled  |
    | Query DB clicked    | disabled | enabled  | enabled  |
    | Clear DB clicked    | enabled  | enabled  | disabled |

### 5. 코드 예시

```js
class Customer {
  constructor(dbName) {
    this.dbName = dbName;
    if (!window.indexedDB) {
      window.alert("Your browser doesn't support a stable version of IndexedDB. \
        Such and such feature will not be available.");
    }
  }

  /**
   * Remove all rows from the database
   * @memberof Customer
   */
  removeAllRows = () => {
    const request = indexedDB.open(this.dbName, 1);

    request.onerror = (event) => {
      console.log('removeAllRows - Database error: ', event.target.error.code,
        " - ", event.target.error.message);
    };

    request.onsuccess = (event) => {
      console.log('Deleting all customers...');
      const db = event.target.result;
      const txn = db.transaction('customers', 'readwrite');
      txn.onerror = (event) => {
        console.log('removeAllRows - Txn error: ', event.target.error.code,
          " - ", event.target.error.message);
      };
      txn.oncomplete = (event) => {
        console.log('All rows removed!');
      };
      const objectStore = txn.objectStore('customers');
      const getAllKeysRequest = objectStore.getAllKeys();
      getAllKeysRequest.onsuccess = (event) => {
        getAllKeysRequest.result.forEach(key => {
          objectStore.delete(key);
        });
      }
    }
  }

  /**
   * Populate the Customer database with an initial set of customer data
   * @param {[object]} customerData Data to add
   * @memberof Customer
   */
  initialLoad = (customerData) => {
    const request = indexedDB.open(this.dbName, 1);

    request.onerror = (event) => {
      console.log('initialLoad - Database error: ', event.target.error.code,
        " - ", event.target.error.message);
    };

    request.onupgradeneeded = (event) => {
      console.log('Populating customers...');
      const db = event.target.result;
      const objectStore = db.createObjectStore('customers', { keyPath: 'userid' });
      objectStore.onerror = (event) => {
        console.log('initialLoad - objectStore error: ', event.target.error.code,
          " - ", event.target.error.message);
      };

      // Create an index to search customers by name and email
      objectStore.createIndex('name', 'name', { unique: false });
      objectStore.createIndex('email', 'email', { unique: true });

      // Populate the database with the initial set of rows
      customerData.forEach(function(customer) {
        objectStore.put(customer);
      });
      db.close();
    };
  }
}

// Web page event handlers
const DBNAME = 'customer_db';

/**
 * Clear all customer data from the database
 */
const clearDB = () => {
  console.log('Delete all rows from the Customers database');
  let customer = new Customer(DBNAME);
  customer.removeAllRows();
}

/**
 * Add customer data to the database
 */
const loadDB = () => {
  console.log('Load the Customers database');

  // Customers to add to initially populate the database with
  const customerData = [
    { userid: '444', name: 'Bill', email: 'bill@company.com' },
    { userid: '555', name: 'Donna', email: 'donna@home.org' }
  ];
  let customer = new Customer(DBNAME);
  customer.initialLoad(customerData);
}
```

### 8. 인출 체크포인트

- [ ] ‘Your First DB App — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Your First DB App — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Your First DB App — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/First-DB-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/First-DB-App.md

---
