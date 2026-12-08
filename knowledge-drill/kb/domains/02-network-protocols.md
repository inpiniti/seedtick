# 컴퓨터 네트워크 & 프로토콜

> 자동 컴파일된 도메인 백과사전입니다. 원자 카드 27개 · 2026-12-08

## 목차

1. [TCP 3-way 핸드셰이크와 4-way 종료](#tcp-3-way-핸드셰이크와-4-way-종료)
2. [Book Finder App — 설계 요구사항](#book-finder-app-설계-요구사항)
3. [Drawing App — 설계 요구사항](#drawing-app-설계-요구사항)
4. [Lorem Ipsum Generator — 설계 요구사항](#lorem-ipsum-generator-설계-요구사항)
5. [Math Formula Editor — 설계 요구사항](#math-formula-editor-설계-요구사항)
6. [Meme Generator App — 설계 요구사항](#meme-generator-app-설계-요구사항)
7. [Movie Database App — 설계 요구사항](#movie-database-app-설계-요구사항)
8. [Password Generator — 설계 요구사항](#password-generator-설계-요구사항)
9. [Random Meal Generator — 설계 요구사항](#random-meal-generator-설계-요구사항)
10. [This or That Game — 설계 요구사항](#this-or-that-game-설계-요구사항)
11. [HTTP/1.1 · HTTP/2 · HTTP/3의 진화](#http-1-1-http-2-http-3의-진화)
12. [CDN과 로드 밸런싱](#cdn과-로드-밸런싱)
13. [DNS 재귀 해석과 캐싱](#dns-재귀-해석과-캐싱)
14. [WebSocket과 Server-Sent Events](#websocket과-server-sent-events)
15. [Battleship Bot — 설계 요구사항](#battleship-bot-설계-요구사항)
16. [Chrome Theme Extension — 설계 요구사항](#chrome-theme-extension-설계-요구사항)
17. [Countdown Timer — 설계 요구사항](#countdown-timer-설계-요구사항)
18. [Markdown Table Generator — 설계 요구사항](#markdown-table-generator-설계-요구사항)
19. [Pomodoro Clock — 설계 요구사항](#pomodoro-clock-설계-요구사항)
20. [QRCode Badge Generator — 설계 요구사항](#qrcode-badge-generator-설계-요구사항)
21. [Roman to Decimal numbers Converter — 설계 요구사항](#roman-to-decimal-numbers-converter-설계-요구사항)
22. [TrueOrFalse — 설계 요구사항](#trueorfalse-설계-요구사항)
23. [Typing Practice — 설계 요구사항](#typing-practice-설계-요구사항)
24. [TCP 혼잡 제어와 흐름 제어](#tcp-혼잡-제어와-흐름-제어)
25. [TLS 1.3 핸드셰이크와 HTTPS](#tls-1-3-핸드셰이크와-https)
26. [I/O 멀티플렉싱: select · poll · epoll](#i-o-멀티플렉싱-select-poll-epoll)
27. [My Podcast Library — 설계 요구사항](#my-podcast-library-설계-요구사항)

---

## TCP 3-way 핸드셰이크와 4-way 종료

- **ID**: `net.tcp-handshake-teardown` · **난이도**: ★★☆☆☆ · **빈출**: 5/5 · **품질**: curated
- **English**: TCP Three-way Handshake, Four-way Teardown, SYN, ACK, TIME_WAIT

### 1. 한 줄 핵심 정의

TCP는 연결 수립 시 SYN → SYN+ACK → ACK로 양방향 시퀀스 번호를 합의하고, 종료 시 FIN/ACK를 양방향으로 주고받아 half-close를 처리한 뒤 TIME_WAIT로 늦은 패킷을 정리한다.

### 2. 왜 필요한가

연결 지향 신뢰성의 출발점이다. 핸드셰이크가 왜 3단계인지, 종료가 왜 4단계인지, TIME_WAIT가 왜 필요한지 이해해야 연결 폭증·포트 고갈·지연 문제를 진단할 수 있다.

### 3. 내부 동작 메커니즘

1. **연결 수립**
   - 클라이언트가 SYN(seq=x)을 보내고 SYN_SENT로 전이한다.
   - 서버가 SYN+ACK(seq=y, ack=x+1)를 보내고 SYN_RCVD로 전이한다.
   - 클라이언트가 ACK(ack=y+1)를 보내고 ESTABLISHED가 된다.
   - 3단계인 이유는 양쪽이 서로의 수신 능력과 초기 시퀀스 번호를 확인하기 위해서다. 2단계로는 서버가 클라이언트의 수신 능력을 확인할 수 없다.
2. **종료**
   - 능동 종료 측이 FIN을 보내고 FIN_WAIT_1로 전이한다.
   - 상대가 ACK를 보내면 CLOSE_WAIT, 능동 측은 FIN_WAIT_2가 된다. 이 상태에서 상대는 남은 데이터를 보낼 수 있다(half-close).
   - 상대가 데이터를 다 보낸 뒤 FIN을 보내면 능동 측이 ACK를 보내고 TIME_WAIT로 전이한다.
   - 2MSL 동안 TIME_WAIT를 유지해 마지막 ACK 유실 시 재전송에 대응하고, 이전 연결의 늦은 세그먼트가 새 연결에 섞이지 않게 한다.
3. **상태 확인**: `ss -tan`으로 SYN-SENT, SYN-RECV, TIME-WAIT, CLOSE-WAIT 등을 확인한다.

### 4. 비교와 트레이드오프

| 구분 | 핸드셰이크 | 종료 |
| :--- | :--- | :--- |
| 단계 | 3-way | 4-way (half-close) |
| 핵심 플래그 | SYN, ACK | FIN, ACK |
| 대기 상태 | SYN_SENT / SYN_RCVD | TIME_WAIT / CLOSE_WAIT |
| 목적 | 시퀀스 합의, 수신 확인 | 양방향 종료, 늦은 패킷 정리 |

### 5. 코드 예시

```bash
# 연결 상태와 큐 확인
ss -tan state time-wait
ss -lnt
# 커널 파라미터
sysctl net.ipv4.tcp_tw_reuse net.ipv4.tcp_fin_timeout
```

TIME_WAIT가 많다고 무조건 문제는 아니다. 짧은 연결을 초당 수만 번 만들면 포트 고갈이 발생할 수 있으므로 커넥션 풀·keep-alive가 근본 해법이다.

### 6. 흔한 오개념

- **오개념**: TCP 연결은 2-way면 충분하다.
  - **실제**: 서버는 SYN+ACK를 보냈지만 클라이언트가 그 ACK를 받았는지 알 수 없다. 3번째 ACK가 있어야 양쪽의 송수신 능력과 시퀀스가 확인된다.
- **오개념**: TIME_WAIT는 서버 버그다.
  - **실제**: 정상적인 종료 절차의 일부다. 늦은 중복 세그먼트 차단과 마지막 ACK 재전송을 보장한다. 문제는 과도한 단명 연결이다.
- **오개념**: CLOSE_WAIT는 네트워크 문제다.
  - **실제**: 상대가 FIN을 보냈는데 애플리케이션이 close()를 호출하지 않아 생기는 경우가 많다. 파일 디스크립터 누수의 신호다.

### 7. 엣지 케이스

- SYN flood는 SYN_RECV 큐를 고갈시킨다. SYN cookies로 완화한다.
- keep-alive는 유휴 연결을 재사용해 핸드셰이크와 TIME_WAIT를 줄인다.
- NAT 환경에서는 idle timeout이 짧아 keep-alive 주기를 조정해야 한다.

### 8. 인출 체크포인트

- [ ] 3-way 핸드셰이크의 각 단계와 목적을 설명했는가
- [ ] 4-way 종료와 half-close를 설명했는가
- [ ] TIME_WAIT와 CLOSE_WAIT의 원인과 의미를 구분했는가

### 9. 원문 근거

- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md
- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md

---

## Book Finder App — 설계 요구사항

- **ID**: `net.book-finder-app-설계-요구사항-1mfb` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Book Finder App, Book Finder App

### 1. 한 줄 핵심 정의

Create an application that will allow users to search for books by entering a query (Title, Author, etc). Display the resulting books in a list on the page with all the corresponding data.

### 2. 왜 필요한가

‘Book Finder App — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/Book-Finder-App.md` 원문 “Book Finder App”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Book Finder App

**Tier:** 2-Intermediate

Create an application that will allow users to search for books by entering a query (Title, Author, etc). Display the resulting books in a list on the page with all the corresponding data.

## User Stories

- [ ] User can enter a search query into an `input` field
- [ ] User can submit the query. This will call an API that will return an array of books with the corresponding data (**Title**, **Author**, **Published Date**, **Picture**, etc)
- [ ] User can see the list of books appearing on the page

## Bonus features

- [ ] For each item in the list add a link that will send the User to an external site which has more information about the book
- [ ] Implement a Responsive Design
- [ ] Add loading animations

## Useful links and resources

You can use the [Google Books API](https://developers.google.com/books/docs/overview)

## Example projects

[Book Finder](https://book-finder-by-deyl.netlify.com/)
[Search Books](https://booksure.netlify.app/)

### 8. 인출 체크포인트

- [ ] ‘Book Finder App — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Book Finder App — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Book Finder App — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/Book-Finder-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/Book-Finder-App.md

---

## Drawing App — 설계 요구사항

- **ID**: `net.drawing-app-설계-요구사항-2bpc` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Drawing App, Drawing App

### 1. 한 줄 핵심 정의

Create digital artwork on a canvas on the web to share online and also export as images.

### 2. 왜 필요한가

‘Drawing App — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/Drawing-App.md` 원문 “Drawing App”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Drawing App

**Tier:** 2-Intermediate

Create digital artwork on a canvas on the web to share online and also export as images.

## User Stories

-   [ ] User can draw in a `canvas` using the mouse
-   [ ] User can change the color
-   [ ] User can change the size of the tool
-   [ ] User can press a button to clear the `canvas`

## Bonus features

-   [ ] User can save the artwork as an image (`.png`, `.jpg`, etc format)
-   [ ] User can draw different shapes (`rectangle`, `circle`, `star`, etc)
-   [ ] User can share the artwork on social media

## Useful links and resources

-   [Learn how to create a Drawing Application using p5js](https://www.florin-pop.com/blog/2019/04/drawing-app-built-with-p5js/)

## Example projects

-   [Drawing App by Florin Pop](https://codepen.io/FlorinPop17/full/VNYyZQ)
-   [Drawing App by t0mm4rx](https://codepen.io/t0mm4rx/full/dLowvZ)

### 8. 인출 체크포인트

- [ ] ‘Drawing App — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Drawing App — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Drawing App — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/Drawing-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/Drawing-App.md

---

## Lorem Ipsum Generator — 설계 요구사항

- **ID**: `net.lorem-ipsum-generator-설계-요구사항-1zkj` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Lorem Ipsum Generator, Lorem Ipsum Generator

### 1. 한 줄 핵심 정의

Lorem Ipsum is simply dummy text of the printing and typesetting industry. This app should generate passages of lorem ipsum text suitable for use as placeholder copy in web pages, graphics, and more.

### 2. 왜 필요한가

‘Lorem Ipsum Generator — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/Lorem-Ipsum-Generator.md` 원문 “Lorem Ipsum Generator”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Lorem Ipsum Generator

**Tier:** 1-Beginner

Lorem Ipsum is simply dummy text of the printing and typesetting industry.
This app should generate passages of lorem ipsum text suitable for use as placeholder copy in web pages, graphics, and more.

## User Stories

-   [ ] User can type into an input field the number of paragraphs of lorem ipsum to be generated
-   [ ] Use can see the generated paragraphs of lorem ipsum and is able to copy them

## Trello Board

You can track your progress by cloning this [Trello Board](https://trello.com/b/T0xA0Glj/lorem-ipsum-generator)

## Useful links and resources

-   [lorem-ipsum npm package](https://www.npmjs.com/package/lorem-ipsum)
-   [lorem-ipsum CDN](https://www.jsdelivr.com/package/npm/lorem-ipsum)

## Example projects

-   [Lipsum.com](https://www.lipsum.com/)

### 8. 인출 체크포인트

- [ ] ‘Lorem Ipsum Generator — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Lorem Ipsum Generator — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Lorem Ipsum Generator — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/Lorem-Ipsum-Generator.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/Lorem-Ipsum-Generator.md

---

## Math Formula Editor — 설계 요구사항

- **ID**: `net.math-formula-editor-설계-요구사항-s3sn` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Math Formula Editor, Math Formula Editor

### 1. 한 줄 핵심 정의

An app (desktop or web) which you can use to edit different kinds of math formulas. The app will be particularry useful for doing your math homework digitally.

### 2. 왜 필요한가

‘Math Formula Editor — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/math-editor.md` 원문 “Math Formula Editor”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Math Formula Editor

**Tier:** 2-Intermediate

An app (desktop or web) which you can use to edit different kinds of math formulas. The app will be particularry useful for doing your math homework digitally.

The app will probably use a math markup system such as LaTeX.

## User Stories

-   [ ] User can write to a text document
-   [ ] User can add a math formula to that text document
-   [ ] User can save the document either to a database or as a file locally
-   [ ] User can load the file and all the formulas should be still intact

## Bonus features

-   [ ] User can change the font size of text
-   [ ] User can change other attributes of text (color, bold, etc.)
-   [ ] User can add images to the document

## Useful links and resources

-   [Mathquill](http://mathquill.com/)

## Example projects

-   [L'math, a math editor for finnish high school students, change the language on the top left corner](https://www.lehtodigital.fi/lmath/?p=download)
-   [Online demo of a simple math editor](https://math-demo.abitti.fi)

### 8. 인출 체크포인트

- [ ] ‘Math Formula Editor — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Math Formula Editor — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Math Formula Editor — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/math-editor.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/math-editor.md

---

## Meme Generator App — 설계 요구사항

- **ID**: `net.meme-generator-app-설계-요구사항-6odf` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Meme Generator App, Meme Generator App

### 1. 한 줄 핵심 정의

Allow users to generate custom memes by adding text over an image.

### 2. 왜 필요한가

‘Meme Generator App — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/Meme-Generator-App.md` 원문 “Meme Generator App”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Meme Generator App

**Tier:** 2-Intermediate

Allow users to generate custom memes by adding text over an image.

## User Stories

-   [ ] User can upload an image that will appear in a canvas
-   [ ] User can add text in the top part of the image
-   [ ] User can add text in the bottom part of the image
-   [ ] User can select the color of the text
-   [ ] User can select the size of the text
-   [ ] User can save the resulting meme

## Bonus features

-   [ ] User can select the font-family for the text
-   [ ] User can share the meme on social media (twitter, reddit, facebook, etc)
-   [ ] User can drag the text around and place it wherever he wants on top of the image
-   [ ] User can draw shapes on top of the image (circles, rectangles, or free drawing with the mouse)

## Useful links and resources

Working with canvas is made very easy by the [p5js](http://p5js.org/) library.

## Example projects

-   [Meme Generator by imgflip](https://imgflip.com/memegenerator)
-   [Meme Generator by Niels Vadot](https://codepen.io/ninivert/pen/BpLKRx)

### 8. 인출 체크포인트

- [ ] ‘Meme Generator App — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Meme Generator App — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Meme Generator App — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/Meme-Generator-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/Meme-Generator-App.md

---

## Movie Database App — 설계 요구사항

- **ID**: `net.movie-database-app-설계-요구사항-1xlk` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Movie Database App, Movie Database App

### 1. 한 줄 핵심 정의

Find your next movie or create your watchlist with this App. It include reviews, rating, actors and anything you need to know about the movie.

### 2. 왜 필요한가

‘Movie Database App — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/3-Advanced/Movie-App.md` 원문 “Movie Database App”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Movie Database App

**Tier:** 3-Advanced

Find your next movie or create your watchlist with this App. It include reviews, rating, actors and anything you need to know about the movie.

-   This application will help users find their next movie to watch by showing helpful stats
-   Resource needed for the project is movie api, examples include Imdb, MovieDB etc.

## User Stories

-   [ ] User can see all the latest movie on the front page
-   [ ] User scroll down to see all other movies according to release date
-   [ ] User can click on any of the movie to go to their own separate page
-   [ ] User can then see all about the movie ratings, about, actors present on each separate movie page

## Bonus features

-   [ ] User can create an account
-   [ ] User can create their own watch list
-   [ ] User can review movies

## Useful links and resources

-   [MovieDB Api](https://developers.themoviedb.org/3)

## Example projects

[Movie Database App w/ React by Oliver Gomes](http://phobic-heat.surge.sh/)  
[Movie Browser App w/ React&Redux&Bootstrap by Nataliia Pylypenko](https://api-cinema-10d15.firebaseapp.com/)

### 8. 인출 체크포인트

- [ ] ‘Movie Database App — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Movie Database App — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Movie Database App — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/3-Advanced/Movie-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/3-Advanced/Movie-App.md

---

## Password Generator — 설계 요구사항

- **ID**: `net.password-generator-설계-요구사항-g7p2` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Password Generator, Password Generator

### 1. 한 줄 핵심 정의

Generate passwords based on certain characteristics selected by the user.

### 2. 왜 필요한가

‘Password Generator — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/Password-Generator.md` 원문 “Password Generator”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Password Generator

**Tier:** 2-Intermediate

Generate passwords based on certain characteristics selected by the user.

## User Stories

- [ ] User can select the length of the generated password
- [ ] User can select one or multiple of the following: `Include uppercase letters`, `Include lowercase letters`, `Include numbers`, `Include symbols`
- [ ] By clicking the `Generate password` button, the user can see a password being generated
- [ ] User can click a `Copy to clipboard` button which will save the password to the clipboard

## Bonus features

- [ ] User can see the password strength

## Useful links and resources

- [Password strength checked - zxcvbn](https://github.com/dropbox/zxcvbn)

## Example projects

- [Password Generator by Florin Pop on Codepen](https://codepen.io/FlorinPop17/full/BaBePej)
- [PasswordGenerator](https://passwordsgenerator.net)
- [Enhanced Password Generator by Snehal Mahasagar](https://github.com/Snehalmahasagar/Random-Password_Generator)

### 8. 인출 체크포인트

- [ ] ‘Password Generator — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Password Generator — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Password Generator — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/Password-Generator.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/Password-Generator.md

---

## Random Meal Generator — 설계 요구사항

- **ID**: `net.random-meal-generator-설계-요구사항-d7il` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Random Meal Generator, Random Meal Generator

### 1. 한 줄 핵심 정의

Generate a random meal from an API.

### 2. 왜 필요한가

‘Random Meal Generator — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/Random-Meal-Generator.md` 원문 “Random Meal Generator”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Random Meal Generator

**Tier:** 1-Beginner

Generate a random meal from an API.

## User Stories

- [ ] User can click a button that will get a random meal from an external API (see below)
- [ ] The app should display: **Recipe name**, **Ingredients**, **Instructions** and a **Picture** of the meal
- [ ] By clicking the button again, another meal will be generated

## Bonus features

- [ ] The app should display a **YouTube Video**

## Useful links and resources

- [TheMealDB API](https://www.themealdb.com)

## Example projects

- [Random Meal Generator by Florin Pop on Codepen](https://codepen.io/FlorinPop17/full/WNeggor)
- [Random Meal Generator by ShinSpiegel on github](https://github.com/shinspiegel/random-meal-generator)

### 8. 인출 체크포인트

- [ ] ‘Random Meal Generator — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Random Meal Generator — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Random Meal Generator — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/Random-Meal-Generator.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/Random-Meal-Generator.md

---

## This or That Game — 설계 요구사항

- **ID**: `net.this-or-that-game-설계-요구사항-mwwb` · **난이도**: ★★☆☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: This, That Game

### 1. 한 줄 핵심 정의

A game in which the user can select their favorite image between two choices.

### 2. 왜 필요한가

‘This or That Game — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/This-or-That-Game.md` 원문 “This or That Game”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# This or That Game

**Tier:** 2-Intermediate

A game in which the user can select their favorite image between two choices.

**Note**: `image`s - might be dogs (as in the example below), cats, cars, houses, pretty much anything.

## User Stories

- [ ] User can see two images
- [ ] User can select it's favorite from the two images
- [ ] After a selection is made, other 2 images are displayed

## Bonus features

- [ ] Add a smooth animation when switching between images
- [ ] Save the votes in a database
- [ ] Add a leaderboard in which the user can see the top 10 voted images

## Useful links and resources

- [Public APIs](https://github.com/public-apis/public-apis) - access to a lot of Public APIs

## Example projects

- [This or That (w/ dogs) by Florin Pop on Codepen](https://codepen.io/FlorinPop17/full/rNBRYKZ)

### 8. 인출 체크포인트

- [ ] ‘This or That Game — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘This or That Game — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘This or That Game — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/This-or-That-Game.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/This-or-That-Game.md

---

## HTTP/1.1 · HTTP/2 · HTTP/3의 진화

- **ID**: `net.http-versions` · **난이도**: ★★★☆☆ · **빈출**: 5/5 · **품질**: curated
- **English**: HTTP/1.1, HTTP/2 Multiplexing, HPACK, HTTP/3 QUIC, HOL Blocking

### 1. 한 줄 핵심 정의

HTTP/1.1은 텍스트 기반 요청/응답과 지속 연결을, HTTP/2는 하나의 TCP 연결 위에서 스트림을 다중화하고 헤더를 압축하며, HTTP/3는 QUIC(UDP) 위에서 TCP의 HOL 블로킹을 없앤다.

### 2. 왜 필요한가

프로토콜 버전에 따라 성능 병목이 달라진다. 도메인 샤딩·스프라이트 같은 HTTP/1.1 최적화가 HTTP/2에서는 역효과가 날 수 있고, HTTP/3는 네트워크 전환과 손실 복구에서 이점이 있다.

### 3. 내부 동작 메커니즘

1. **HTTP/1.1**: 사람이 읽는 텍스트 메시지. keep-alive로 연결을 재사용하지만 파이프라이닝은 HOL 블로킹과 프록시 호환 문제로 거의 쓰이지 않는다. 브라우저는 도메인당 6개 안팎의 연결을 연다.
2. **HTTP/2**: 바이너리 프레이밍, 하나의 연결에 여러 스트림, 스트림별 흐름 제어, HPACK 헤더 압축, 서버 푸시(사실상 폐기). TCP 순서 보장 때문에 패킷 하나가 유실되면 모든 스트림이 막히는 TCP-level HOL 블로킹이 남는다.
3. **HTTP/3**: QUIC은 UDP 위에 신뢰성·혼잡 제어를 구현하고, 스트림별 독립 복구로 HOL 블로킹을 줄인다. 0-RTT/1-RTT 연결 수립, 연결 마이그레이션, TLS 1.3 통합이 특징이다.
4. **협상**: HTTP/2는 ALPN(h2), HTTP/3는 Alt-Svc와 HTTPS DNS 레코드로 발견한다. 클라이언트는 보통 HTTP/1.1 → h2 → h3 순으로 시도한다.
5. **캐싱**: 버전과 무관하게 Cache-Control, ETag, Vary가 핵심이다.

### 4. 비교와 트레이드오프

| 구분 | HTTP/1.1 | HTTP/2 | HTTP/3 |
| :--- | :--- | :--- | :--- |
| 전송 | TCP | TCP | QUIC/UDP |
| 다중화 | 제한적(연결 여러 개) | 스트림 다중화 | 스트림 독립 |
| HOL 블로킹 | 연결 단위 | TCP 레벨 | 대부분 완화 |
| 헤더 | 텍스트 반복 | HPACK | QPACK |
| 연결 수립 | TCP+TLS | TCP+TLS | QUIC 1-RTT/0-RTT |

### 5. 코드 예시

```bash
curl -I --http2 https://example.com
curl -I --http3 https://example.com
# ALPN 협상 확인
openssl s_client -connect example.com:443 -alpn h2,http/1.1
```

HTTP/2에서는 도메인 샤딩보다 하나의 연결을 쓰는 편이 낫다. HTTP/3는 패킷 손실이 잦은 모바일 네트워크에서 체감 이점이 크다.

### 6. 흔한 오개념

- **오개념**: HTTP/2는 TCP HOL 블로킹을 완전히 없앤다.
  - **실제**: 애플리케이션 레벨 다중화는 하지만 TCP 순서 보장 때문에 손실된 패킷이 있으면 모든 스트림이 기다린다. 이를 없앤 것은 HTTP/3/QUIC이다.
- **오개념**: HTTP/1.1 최적화(도메인 샤딩, 스프라이트)는 항상 유효하다.
  - **실제**: HTTP/2에서는 추가 연결이 다중화 이점을 깨고, 캐시 효율도 나빠질 수 있다. 프로토콜에 맞춰 최적화를 바꿔야 한다.
- **오개념**: HTTP/3는 UDP라서 신뢰성이 없다.
  - **실제**: QUIC이 UDP 위에 ACK, 재전송, 혼잡 제어를 구현한다. UDP는 기반 전송일 뿐이며 QUIC은 신뢰성을 제공한다.

### 7. 엣지 케이스

- HTTP/2 서버 푸시는 브라우저 지원 중단으로 103 Early Hints가 대안이 되었다.
- HTTP/3는 일부 네트워크에서 UDP가 차단되어 TCP 폴백이 필요하다.
- QPACK은 헤더 블록 간 순서 의존성을 관리해 HOL 블로킹을 피한다.

### 8. 인출 체크포인트

- [ ] HTTP/1.1·2·3의 전송 계층과 다중화 방식을 비교했는가
- [ ] TCP-level HOL 블로킹과 QUIC의 스트림 독립 복구를 설명했는가
- [ ] 프로토콜 버전에 따라 최적화 전략이 달라지는 예를 들었는가

### 9. 원문 근거

- `yangshun/front-end-interview-handbook/questions/network-questions.md` — https://github.com/yangshun/front-end-interview-handbook/blob/HEAD/questions/network-questions.md
- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## CDN과 로드 밸런싱

- **ID**: `net.cdn-load-balancing` · **난이도**: ★★★☆☆ · **빈출**: 4/5 · **품질**: curated
- **English**: CDN, Edge Cache, Load Balancer, L4/L7, Consistent Hashing, Health Check

### 1. 한 줄 핵심 정의

CDN은 사용자와 가까운 엣지에 콘텐츠를 캐시해 지연과 원본 부하를 줄이고, 로드 밸런서는 여러 서버에 트래픽을 분산해 처리량과 가용성을 높인다.

### 2. 왜 필요한가

단일 서버는 지리적 지연과 장애에 취약하다. CDN 캐시 키·TTL·무효화와 L4/L7 분산 알고리즘을 이해해야 성능과 장애 대응을 설계할 수 있다.

### 3. 내부 동작 메커니즘

1. **DNS/CDN 라우팅**: 사용자 DNS 질의에 가장 가까운 엣지 IP를 반환하거나 Anycast로 같은 IP를 여러 위치에 광고한다.
2. **캐시 키**: URL, Host, Vary 헤더, 쿼리 문자열 등으로 구성된다. 불필요한 쿠키/쿼리가 키에 들어가면 캐시 적중률이 떨어진다.
3. **TTL과 무효화**: `Cache-Control: s-maxage`, `stale-while-revalidate`를 사용한다. purge는 전 세계 엣지에 전파되는 데 시간이 걸린다.
4. **L4 LB**: TCP/UDP 5-tuple 기준으로 연결을 분산한다. 빠르지만 HTTP 내용을 보지 못한다.
5. **L7 LB**: Host/Path/Header 기반 라우팅, TLS 종료, 재시도, 서킷 브레이킹이 가능하다. 대신 연결을 종료하고 다시 맺는 비용이 있다.
6. **알고리즘**: round robin, least connections, weighted, IP hash, consistent hashing. 상태 저장 서비스는 세션 친화성이나 공유 저장소가 필요하다.
7. **헬스 체크**: shallow(포트 응답)와 deep(의존성 포함)을 구분한다. 너무 민감하면 연쇄 장애, 너무 둔하면 오래된 서버로 트래픽이 간다.

### 4. 비교와 트레이드오프

| 구분 | L4 LB | L7 LB |
| :--- | :--- | :--- |
| 기준 | IP/포트/프로토콜 | HTTP 경로/헤더 |
| TLS | 통과 가능 | 종료/재암호화 |
| 라우팅 | 단순 | 콘텐츠 기반 |
| 비용 | 낮음 | 높음 |

### 5. 코드 예시

```nginx
upstream app {
  least_conn;
  server 10.0.0.1:3000 max_fails=3 fail_timeout=10s;
  server 10.0.0.2:3000 max_fails=3 fail_timeout=10s;
}

location /api/ {
  proxy_pass http://app;
  proxy_next_upstream error timeout http_502;
}
```

CDN 캐시 적중률을 높이려면 정적 자산에 콘텐츠 해시 파일명을 붙이고, HTML은 짧은 TTL + 재검증을 사용한다.

### 6. 흔한 오개념

- **오개념**: CDN은 정적 파일만 캐시한다.
  - **실제**: 동적 응답도 캐시할 수 있다. API 응답에 s-maxage와 Vary를 적절히 설정하면 엣지 캐시가 가능하다. 다만 개인화·인증 응답은 주의해야 한다.
- **오개념**: 로드 밸런서는 트래픽을 균등하게 나눈다.
  - **실제**: least connections, weighted, consistent hashing 등 목적에 따라 다르다. 요청 비용이 다르면 균등 분배가 오히려 불균형을 만든다.
- **오개념**: CDN purge는 즉시 전 세계에 반영된다.
  - **실제**: 엣지 노드와 중간 캐시에 전파되는 데 시간이 걸릴 수 있다. 버전드 URL이 더 안전하다.

### 7. 엣지 케이스

- CDN이 `Vary: Accept-Encoding`을 무시하면 압축/비압축 응답이 섞일 수 있다.
- 웹소켓/SSE는 CDN의 idle timeout과 버퍼링 설정에 영향을 받는다.
- consistent hashing은 노드 추가/제거 시 키 재배치를 줄이지만 가상 노드가 필요하다.

### 8. 인출 체크포인트

- [ ] CDN 캐시 키와 TTL/무효화 전략을 설명했는가
- [ ] L4와 L7 로드 밸런서의 차이를 설명했는가
- [ ] least connections/consistent hashing의 적용 상황을 설명했는가

### 9. 원문 근거

- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md
- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## DNS 재귀 해석과 캐싱

- **ID**: `net.dns-resolution` · **난이도**: ★★★☆☆ · **빈출**: 4/5 · **품질**: curated
- **English**: DNS Resolution, Recursive Resolver, Iterative Query, TTL, CNAME, DNSSEC

### 1. 한 줄 핵심 정의

DNS는 도메인 이름을 IP 주소로 바꾸는 분산 계층 데이터베이스로, 스텁 리졸버 → 재귀 리졸버 → 루트/ TLD/권한 서버 순으로 질의하고 TTL 동안 결과를 캐시한다.

### 2. 왜 필요한가

서비스 장애의 상당수가 DNS 전파·TTL·CNAME 체인에서 발생한다. 로드 밸런싱, CDN, 장애 조치, 이메일 인증 모두 DNS에 의존하므로 해석 순서와 캐시 동작을 알아야 한다.

### 3. 내부 동작 메커니즘

1. 애플리케이션이 `example.com`을 요청하면 OS 스텁 리졸버가 `/etc/resolv.conf` 또는 시스템 설정의 재귀 리졸버에 질의한다.
2. 재귀 리졸버는 캐시에 없으면 루트 서버에 질의해 `.com` TLD 서버 목록을 받는다.
3. TLD 서버에서 `example.com` 권한 서버를 받고, 권한 서버에서 A/AAAA 레코드를 받는다.
4. 재귀 리졸버는 TTL 동안 응답을 캐시한다. TTL이 짧으면 변경은 빨리 퍼지지만 질의 부하가 커진다.
5. CNAME은 별칭을 연결한다. CNAME 체인이 길면 지연과 루프 위험이 있다.
6. DNSSEC는 레코드에 서명해 위·변조를 검증하지만 기밀성은 제공하지 않는다. DoH/DoT는 전송 구간 암호화를 제공한다.
7. 브라우저와 OS도 자체 DNS 캐시를 가지며, 서비스 워커·프록시 설정에 영향을 받는다.

### 4. 비교와 트레이드오프

| 서버 | 역할 |
| :--- | :--- |
| 스텁 리졸버 | OS/앱의 첫 질의 |
| 재귀 리졸버 | 대신 반복 질의, 캐싱 |
| 루트 서버 | TLD 위치 안내 |
| TLD 서버 | 권한 서버 안내 |
| 권한 서버 | 실제 레코드 응답 |

### 5. 코드 예시

```bash
dig +trace example.com
dig example.com A
dig example.com MX
# TTL 확인
dig example.com A +noall +answer
# DNSSEC 검증
dig +dnssec example.com
```

TTL을 300초로 낮추면 장애 조치가 빨라지지만 질의량이 늘어난다. 이전 TTL이 남아 있으므로 변경 전에 미리 낮춰 두어야 한다.

### 6. 흔한 오개념

- **오개념**: DNS 변경은 즉시 모든 사용자에게 반영된다.
  - **실제**: 재귀 리졸버와 클라이언트 캐시에 이전 TTL이 남아 있다. 전파에 TTL만큼 걸릴 수 있다.
- **오개념**: CNAME은 IP 주소를 직접 가리킨다.
  - **실제**: CNAME은 다른 도메인 이름을 가리킨다. 최종 A/AAAA 레코드까지 추가 해석이 필요하다.
- **오개념**: DNSSEC는 DNS 질의를 암호화한다.
  - **실제**: DNSSEC는 응답의 무결성과 출처를 서명으로 검증한다. 기밀성은 DoH/DoT가 제공한다.

### 7. 엣지 케이스

- negative caching은 NXDOMAIN 응답도 TTL만큼 캐시한다.
- CNAME을 zone apex에 두면 MX/TXT와 충돌할 수 있어 ALIAS/ANAME을 쓰는 DNS가 있다.
- split-horizon DNS는 내부/외부에 다른 응답을 준다. VPN 환경에서 자주 문제가 된다.

### 8. 인출 체크포인트

- [ ] 재귀 질의와 반복 질의의 차이를 설명했는가
- [ ] TTL 캐싱이 변경 전파에 미치는 영향을 설명했는가
- [ ] DNSSEC와 DoH/DoT의 역할을 구분했는가

### 9. 원문 근거

- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md
- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## WebSocket과 Server-Sent Events

- **ID**: `net.websocket-sse` · **난이도**: ★★★☆☆ · **빈출**: 3/5 · **품질**: curated
- **English**: WebSocket, SSE, Full-duplex, Unidirectional Stream, Heartbeat, Reconnection

### 1. 한 줄 핵심 정의

WebSocket은 HTTP 업그레이드 후 양방향 메시지를 주고받는 지속 연결이고, SSE는 HTTP 응답 스트림으로 서버→클라이언트 단방향 이벤트를 보내는 단순한 방식이다.

### 2. 왜 필요한가

채팅·협업 편집은 양방향 지연이 중요하고, 알림·진행률·LLM 토큰 스트리밍은 서버→클라이언트 단방향이면 충분하다. SSE는 프록시/재연결/텍스트 프로토콜이 단순해 운영 부담이 적다.

### 3. 내부 동작 메커니즘

1. **WebSocket**: 클라이언트가 `Upgrade: websocket`과 `Sec-WebSocket-Key`를 보내면 서버가 `101 Switching Protocols`로 응답한다. 이후 프레임 단위 양방향 통신을 한다.
2. WebSocket은 HTTP/1.1 업그레이드 기반이며, HTTP/2에서는 RFC 8441 extended CONNECT로 다중화할 수 있다. 프록시가 업그레이드를 막는 경우가 있다.
3. **SSE**: 서버가 `Content-Type: text/event-stream`으로 응답하고 `data:`, `event:`, `id:`, `retry:` 형식의 이벤트를 보낸다.
4. 브라우저 EventSource는 자동 재연결과 `Last-Event-ID` 기반 재개를 지원한다. 단, POST 본문을 보낼 수 없고 단방향이다.
5. **하트비트**: 프록시 idle timeout을 피하기 위해 주기적 ping/comment를 보낸다.
6. **확장**: 여러 서버로 수평 확장하려면 Redis pub/sub 같은 백엔드로 연결 간 메시지를 fan-out해야 한다.

### 4. 비교와 트레이드오프

| 구분 | WebSocket | SSE |
| :--- | :--- | :--- |
| 방향 | 양방향 | 단방향(서버→클라) |
| 프로토콜 | 별도 프레임 | HTTP 텍스트 |
| 재연결 | 직접 구현 | EventSource 자동 |
| 바이너리 | 지원 | 텍스트만 |
| 프록시 호환 | 업그레이드 필요 | 일반 HTTP |

### 5. 코드 예시

```ts
// SSE 서버 예시 (Elysia/Bun)
app.get('/events', ({ set }) => {
  set.headers['content-type'] = 'text/event-stream';
  set.headers['cache-control'] = 'no-cache';
  const stream = new ReadableStream({
    start(controller) {
      const timer = setInterval(() => {
        controller.enqueue(`data: ${JSON.stringify({ now: Date.now() })}\n\n`);
      }, 1000);
      return () => clearInterval(timer);
    },
  });
  return new Response(stream);
});
```

### 6. 흔한 오개념

- **오개념**: SSE는 HTTP/2에서 동작하지 않는다.
  - **실제**: SSE는 일반 HTTP 응답 스트림이므로 HTTP/2에서도 동작한다. 다만 브라우저/프록시의 연결 수와 버퍼링 설정을 확인해야 한다.
- **오개념**: WebSocket은 자동 재연결을 제공한다.
  - **실제**: WebSocket API는 재연결을 자동으로 하지 않는다. 지수 백오프, 하트비트, 메시지 재전송을 직접 구현해야 한다.
- **오개념**: 양방향 통신에는 항상 WebSocket이 정답이다.
  - **실제**: 서버→클라이언트 스트리밍만 필요하면 SSE가 더 단순하고 프록시 친화적이다. 요청/응답 패턴은 일반 HTTP로 충분하다.

### 7. 엣지 케이스

- 로드 밸런서의 idle timeout보다 짧게 하트비트를 보낸다.
- 모바일 백그라운드에서는 연결이 끊기므로 재개·동기화 전략이 필요하다.
- SSE는 브라우저 연결 수 제한(HTTP/1.1 도메인당 6개)에 영향을 받을 수 있다.

### 8. 인출 체크포인트

- [ ] WebSocket 업그레이드와 SSE 이벤트 스트림의 차이를 설명했는가
- [ ] 자동 재연결과 하트비트 필요성을 설명했는가
- [ ] 수평 확장 시 fan-out이 필요한 이유를 설명했는가

### 9. 원문 근거

- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md
- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## Battleship Bot — 설계 요구사항

- **ID**: `net.battleship-bot-설계-요구사항-7be5` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Battleship Bot, Battleship Bot

### 1. 한 줄 핵심 정의

Battleship Bot takes the Battleship Game Engine to the next level. This challenge uses your Battleship Game Engine to create a presentation layer using Discord's bot API to allow you to play the game via a Discord chat.

### 2. 왜 필요한가

‘Battleship Bot — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/3-Advanced/Battleship-Bot.md` 원문 “Battleship Bot”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Battleship Bot

**Tier:** 3-Advanced

Battleship Bot takes the [Battleship Game Engine](./Battleship-Game-Engine.md)
to the next level. This challenge uses your Battleship Game Engine to create a
presentation layer using Discord's bot API to allow you to play the game
via a Discord chat.

## User Stories

-   [ ] User can display game rules by entering `bb help` into the chat window.
-   [ ] User can start a game by entering `bb start` into the chat
-   [ ] User can target a cell by entering `bb shoot r,c` into the chat window, where `r` and `c` are the row and column coordinates of the cell to be targeted.
-   [ ] User can see the game board showing hits and misses displayed by the bot after each shot is taken
-   [ ] User can see a congratulations message after the shot that sinks the last remaining ship.

## Bonus features

-   [ ] User can surrender a game by entering `bb surrender` in the chat window.
-   [ ] User can see a card containing a graphical representation of the hits and misses rather than a simple 2D table of characters.

## Useful links and resources

- [Battleship Game Engine](./Battleship-Game-Engine.md)
- [How to Create a Discord Bot Under 15 Minutes](https://medium.freecodecamp.org/how-to-create-a-discord-bot-under-15-minutes-fb2fd0083844)
- [Using Embeds in Messages](https://anidiots.guide/first-bot/using-embeds-in-messages)
- [Discord Developer Portal](https://discordapp.com/developers/docs/intro)

## Example projects

- [Gamebot(Battleship)](https://repl.it/talk/challenge/GameBot-Battleship/8813)

### 8. 인출 체크포인트

- [ ] ‘Battleship Bot — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Battleship Bot — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Battleship Bot — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/3-Advanced/Battleship-Bot.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/3-Advanced/Battleship-Bot.md

---

## Chrome Theme Extension — 설계 요구사항

- **ID**: `net.chrome-theme-extension-설계-요구사항-b8mg` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Chrome Theme Extension, Chrome Theme Extension

### 1. 한 줄 핵심 정의

Build your own customized chrome theme extension. You can also add night light (also known as blue light filter) feature that will automatically turn on during the night time so that user's eye won't get stressed while coding whole night or binge watching netflix 😛

### 2. 왜 필요한가

‘Chrome Theme Extension — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/Chrome-Theme-Extension.md` 원문 “Chrome Theme Extension”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Chrome Theme Extension

**Tier:** 2-Intermediate

Build your own customized chrome theme extension. You can also add night light (also known as blue light filter) feature that will automatically turn on during the night time so that user's eye won't get stressed while coding whole night or binge watching netflix 😛

- How chrome extension work(behind the scenes).
- Basic understanding of HTML/CSS, JS, JSON is required.

## User Stories

- [ ] User can make a theme according to their own personal color preference
- [ ] This will extremely benefit the people suffering from color blindness.
- [ ] User can install and set it as the default theme.

## Bonus features

- [ ] Deploy extension to chrome store
- [ ] Add a toggle button to control the night sight feature manually
- [ ] Create same extension for multiple browsers like firefox, etc.

## Useful links and resources

- [Getting Started](https://developer.chrome.com/extensions/getstarted)

## Example projects

- [chrome-developer-edition-dark](https://github.com/KeenRivals/chrome-developer-edition-dark)
- [Night Shift(BlueLight Filter)](https://chrome.google.com/webstore/detail/night-shiftbluelight-filt/hkjikimiiojjiiffmgngnkefacpbgajl?hl=en)

### 8. 인출 체크포인트

- [ ] ‘Chrome Theme Extension — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Chrome Theme Extension — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Chrome Theme Extension — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/Chrome-Theme-Extension.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/Chrome-Theme-Extension.md

---

## Countdown Timer — 설계 요구사항

- **ID**: `net.countdown-timer-설계-요구사항-1ixz` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Countdown Timer, Countdown Timer

### 1. 한 줄 핵심 정의

We all have important events we look forward to in life, birthdays, anniversaries, and holidays to name a few. Wouldn't it be nice to have an app that counts down the months, days, hours, minutes, and seconds to an event? Countdown Timer is just that app!

### 2. 왜 필요한가

‘Countdown Timer — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/Countdown-Timer-App.md` 원문 “Countdown Timer”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Countdown Timer

**Tier:** 1-Beginner

We all have important events we look forward to in life, birthdays,
anniversaries, and holidays to name a few. Wouldn't it be nice to have an app
that counts down the months, days, hours, minutes, and seconds to an event?
Countdown Timer is just that app!

The objective of Countdown Timer is to provide a continuously decrementing
display of the he months, days, hours, minutes, and seconds to a user entered
event.

### Constraints

- Use only builtin language functions for your calculations rather than relying
on a library or package like [MomentJS](https://momentjs.com/). This assumes,
of course, that the language of your choice has adequate date and time
manipulation functions built in.
- You may not use any code generators such as the 
[Counting Down To](https://countingdownto.com/) site. You should develop your
own original implementation. 

## User Stories

-   [ ] User can see an event input box containing an event name field, an
date field, an optional time, and a 'Start' button.
-   [ ] User can define the event by entering its name, the date it is
scheduled to take place, and an optional time of the event. If the time is 
omitted it is assumed to be at Midnight on the event date in the local time
zone.
-   [ ] User can see a warning message if the event name is blank.
-   [ ] User can see a warning message if the event date or time are incorrectly
entered. 
-   [ ] User can see a warning message if the time until the event data and time
that has been entered would overflow the precision of the countdown timer.
-   [ ] User can click on the 'Start' button to see the countdown timer start
displaying the days, hours, minutes, and seconds until the event takes place.
-   [ ] User can see the elements in the countdown timer automatically
decrement. For example, when the remaining seconds count reaches 0 the remaining
minutes count will decrement by 1 and the seconds will start to countdown from 59. This progression must take place from seconds all the way up to the remaining days position in countdown display. 

## Bonus features

-   [ ] User can save the event so that it persists across sessions
-   [ ] User can see an alert when the event is reached
-   [ ] User can specify more than one event. 
-   [ ] User can see a countdown timers for each event that has been defined.

## Useful links and resources

- Images of analog tube-based countdown timers can be found 
[here](https://nixieshop.com/)
- [`clearInterval` MDN](https://developer.mozilla.org/en-US/docs/Web/API/WindowOrWorkerGlobalScope/clearInterval)
- [`setInterval` MDN](https://developer.mozilla.org/en-US/docs/Web/API/WindowOrWorkerGlobalScope/setInterval)
- [Date MDN](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date)

## Example projects

[Simple Clock/Countdown Timer](https://codepen.io/karlo-stekovic/pen/OajKVK)
[Countdown Timer built with React](https://www.florin-pop.com/blog/2019/05/countdown-built-with-react/)

### 8. 인출 체크포인트

- [ ] ‘Countdown Timer — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Countdown Timer — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Countdown Timer — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/Countdown-Timer-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/Countdown-Timer-App.md

---

## Markdown Table Generator — 설계 요구사항

- **ID**: `net.markdown-table-generator-설계-요구사항-1e0e` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Markdown Table Generator, Markdown Table Generator

### 1. 한 줄 핵심 정의

Create an application that will convert a regular table with data provided by the User (optionally) into a Markdown formatted table.

### 2. 왜 필요한가

‘Markdown Table Generator — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/Markdown-Table-Generator.md` 원문 “Markdown Table Generator”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Markdown Table Generator

**Tier:** 2-Intermediate

Create an application that will convert a regular table with data provided by the User (optionally) into a Markdown formatted table.

## User Stories

-   [ ] User can create an `HTML table` with a given number of **Rows** and **Columns**
-   [ ] User can insert text in each cell of the `HTML table`
-   [ ] User can generate a `Markdown formatted table` that will contain the data from the `HTML table`
-   [ ] User can preview the `Markdown formatted table`

## Bonus features

-   [ ] User can copy the `Markdown formatter table` to the clipboard by pressing a button
-   [ ] User can insert a new **Row** or **Column** to a specified location
-   [ ] User can delete a **Row** or a **Column** entirely
-   [ ] User can align (to the _left_, _right_ or _center_) a **cell**, a **column**, a **row**, or the entire **table**

## Useful links and resources

-   [Markdown Guide](https://www.markdownguide.org/)
-   [Marked - A markdown parser](https://github.com/markedjs/marked)
-   [How to Copy to Clipboard](https://www.w3schools.com/howto/howto_js_copy_clipboard.asp)

## Example project

-   [Tables Generator / Markdown Tables](https://www.tablesgenerator.com/markdown_tables)

### 8. 인출 체크포인트

- [ ] ‘Markdown Table Generator — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Markdown Table Generator — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Markdown Table Generator — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/Markdown-Table-Generator.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/Markdown-Table-Generator.md

---

## Pomodoro Clock — 설계 요구사항

- **ID**: `net.pomodoro-clock-설계-요구사항-16cg` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Pomodoro Clock, Pomodoro Clock

### 1. 한 줄 핵심 정의

The Pomodoro Technique is a time management method developed by Francesco Cirillo in the late 1980s. The technique uses a timer to break down work into intervals, traditionally 25 minutes in length, separated by short breaks - 5 minutes.

### 2. 왜 필요한가

‘Pomodoro Clock — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/Pomodoro-Clock.md` 원문 “Pomodoro Clock”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Pomodoro Clock

**Tier:** 1-Beginner

The Pomodoro Technique is a time management method developed by Francesco Cirillo in the late 1980s. The technique uses a timer to break down work into intervals, traditionally 25 minutes in length, separated by short breaks - 5 minutes.

## User Stories

-   [ ] User can see a timer for 25 minutes - the **working** session
-   [ ] After the **working** session is over, the User can see a timer for 5 minutes - the **break** session
-   [ ] User can _start_ / _pause_, _stop_ and _reset_ the timers

## Bonus features

-   [ ] User can hear a sound playing when the timer hits `00:00` - denoting that the session has ended
-   [ ] User can change / customize the minutes in both sessions before starting
-   [ ] User can set a **long break** session of 10 minutes. This will be activated every 4th **break** session

## Useful links and resources

-   More about the [Pomodoro Technique](https://en.m.wikipedia.org/wiki/Pomodoro_Technique)

## Example projects

-   [Joe Weaver's example](https://codepen.io/JoeWeaver/pen/bLbbxK)
-   [FreeCodeCamp Pomodoro Clock example](https://codepen.io/freeCodeCamp/full/XpKrrW)
-   [A desktop pomodoro app for menubar/tray.](https://github.com/amitmerchant1990/pomolectron)
-   [Sheri Richardson's example](https://srd-pomodoro-timer.netlify.com/)

### 8. 인출 체크포인트

- [ ] ‘Pomodoro Clock — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Pomodoro Clock — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Pomodoro Clock — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/Pomodoro-Clock.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/Pomodoro-Clock.md

---

## QRCode Badge Generator — 설계 요구사항

- **ID**: `net.qrcode-badge-generator-설계-요구사항-orwr` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: QRCode Badge Generator, QRCode Badge Generator

### 1. 한 줄 핵심 정의

At some point in your career you will probably find yourself involved helping to coordinate a company-sponsored event or a local technical Meetup. It's not uncommon in these types of gatherings for attendees to want to exchange contact information between themselves.

### 2. 왜 필요한가

‘QRCode Badge Generator — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/QRCode-Badge-App.md` 원문 “QRCode Badge Generator”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# QRCode Badge Generator

**Tier:** 2-Intermediate

At some point in your career you will probably find yourself involved helping
to coordinate a company-sponsored event or a local technical Meetup. It's not
uncommon in these types of gatherings for attendees to want to exchange contact
information between themselves. 

But how to do that? Attendees could always exchange business cards or write
down each others email or social media account names, but that can be slow and
error prone. Wouldn't it be nice to be able to scan a each others badges to
capture this type of information quickly and more dependably? 

If you answered 'Yes!" to this question then QRCode Badge Generator is an
app you will be interested in creating. The objective of this application is
to collect a meeting attendee's name, email address, Twitter, and GitHub 
account names and print a name badge with a QRcode that can be scanned using
a smartphone.

### Requirements & Constraints

- For this app you'll want to use the NPM package 
[QRCode Generator](https://www.npmjs.com/package/qrcode-generator) to encode
the information you collect from the attendee in a QR code.

- To test your implementation you'll need to download a QR code reader onto
your smartphone or tablet. There are many such readers that are free of charge.
Check the app store for your device to find the one that best suites your needs.

## User Stories

-   [ ] User can see an input panel containing input fields for the attendee
name, email address, Twitter account name, GitHub account name, and 'Cancel'
and 'Create' buttons.
-   [ ] User can enter data into these input fields. Note that attendee name
and email address are required, but the Twitter and GitHub account names are
optional fields.
-   [ ] User can click the 'Cancel' button to clear all input fields as well as
the badge panel (see below) if it has been created.
-   [ ] User can click the 'Create' button to generated an image of the 
attendees name badge.
-   [ ] User can see an error message if any of the following are true:
    - Required fields are empty
    - A first name and last name have not been entered
    - Email input field isn't a properly formatted email address
    - Twitter account name doesn't start with '@'
-   [ ] User can see an badge panel displayed on screen containing this 
information, plus a QR code encoded with this information.

## Bonus features

-   [ ] User can see a 'Print' button below the badge panel.
-   [ ] User can see the 'Print' button enabled only after the input fields
have been validated and the badge is displayed in the badge panel.
-   [ ] User can make corrections to the input fields and click 'Create' to
update the contents of the badge panel.
-   [ ] User can click the 'Print' button to reproduce the badge panel on a
label or hardcopy.
-   [ ] User can see the '@' symbol automatically prepended to the Twitter
account name so it doesn't have to be manually entered.

## Useful links and resources

- [QR code (Wikipedia)](https://en.wikipedia.org/wiki/QR_code)
- [QRCode Generator](https://www.npmjs.com/package/qrcode-generator)

## Example projects

[QRCode Generator](https://kazuhikoarase.github.io/qrcode-generator/js/demo/)

### 8. 인출 체크포인트

- [ ] ‘QRCode Badge Generator — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘QRCode Badge Generator — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘QRCode Badge Generator — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/QRCode-Badge-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/QRCode-Badge-App.md

---

## Roman to Decimal numbers Converter — 설계 요구사항

- **ID**: `net.roman-to-decimal-numbers-converter-설계-요구사항-11l7` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Roman, Decimal

### 1. 한 줄 핵심 정의

Roman to Decimal numbers Converter

### 2. 왜 필요한가

‘Roman to Decimal numbers Converter — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/Roman-to-Decimal-Converter.md` 원문 “Roman to Decimal numbers Converter”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Roman to Decimal numbers Converter

**Tier:** 1-Beginner

The numeric system represented by Roman numerals originated in ancient Rome and remained the
usual way of writing numbers throughout Europe well into the Late Middle Ages.
Roman numerals, as used today, employ seven symbols, each with a fixed integer value.

See the below table the _Symbol - Value_ pairs:

-   I - 1
-   V - 5
-   X - 10
-   L - 50
-   C - 100
-   D - 500
-   M - 1000

## User Stories

-   [ ] User should be able to enter one Roman number in an input field
-   [ ] User could see the results in a single output field containing the decimal (base 10) equivalent of the roman number that was entered by pressing a button
-   [ ] If a wrong symbol is entered, the User should see an error

## Bonus features

-   [ ] User could see the conversion to be made automatically as I type
-   [ ] User should be able to convert from decimal to Roman (vice-versa)

## Useful links and resources

-   [An explanation of Roman Numbers](https://en.wikipedia.org/wiki/Roman_numerals)

## Example projects

Try not to view this until you've developed your own solution:

-   [Roman Number Converter](https://www.calculatorsoup.com/calculators/conversions/roman-numeral-converter.php)

### 8. 인출 체크포인트

- [ ] ‘Roman to Decimal numbers Converter — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Roman to Decimal numbers Converter — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Roman to Decimal numbers Converter — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/Roman-to-Decimal-Converter.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/Roman-to-Decimal-Converter.md

---

## TrueOrFalse — 설계 요구사항

- **ID**: `net.trueorfalse-설계-요구사항-1fb9` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: TrueOrFalse, TrueOrFalse

### 1. 한 줄 핵심 정의

Something every developer needs to clearly understand is the result of conditional expressions like x === y. This is a bit more involved for Javascript developers who must also understand the concept of truthiness.

### 2. 왜 필요한가

‘TrueOrFalse — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/1-Beginner/True-or-False-App.md` 원문 “TrueOrFalse”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# TrueOrFalse

**Tier:** 1-Beginner

Something every developer needs to clearly understand is the result of
conditional expressions like `x === y`. This is a bit more involved for
Javascript developers who must also understand the concept of _truthiness_.

TrueOrFalse helps by displaying the result when a conditional operator is
applied to two values. Users can use this to test their knowledge and
explore edge cases.

The two values and the conditional operator are entered by the user and the
result to be displayed will be TRUE or FALSE. The implementation must not use
the `eval()` function to generate the result of the conditional.

## User Stories

-   [ ] User can enter two strings to be compared
-   [ ] User can enter a valid Javascript conditional operator to be used to compare the two strings
-   [ ] User can see the result of the conditional as TRUE or FALSE
-   [ ] User can see a warning if the input strings or conditional operator that has been entered is not valid

## Bonus features

-   [ ] User can specify the type of each of the two strings so numbers can be compared to strings, strings to booleans, etc

## Useful links and resources

-   [Comparison Operators](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/Comparison_Operators)
-   [Conditional Javascript for Experts](https://hackernoon.com/conditional-javascript-for-experts-d2aa456ef67c)
-   [Truthy and Falsy: When all is not equal in Javascript](https://www.sitepoint.com/javascript-truthy-falsy/)

## Example projects

N/A

### 8. 인출 체크포인트

- [ ] ‘TrueOrFalse — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘TrueOrFalse — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘TrueOrFalse — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/1-Beginner/True-or-False-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/1-Beginner/True-or-False-App.md

---

## Typing Practice — 설계 요구사항

- **ID**: `net.typing-practice-설계-요구사항-fn5r` · **난이도**: ★★★☆☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Typing Practice, Typing Practice

### 1. 한 줄 핵심 정의

Some things are so obvious they can be easily overlooked. As a developer your ability to type quickly and accurately is one factor that influences your development productivity. The objective of the Typing Practice app is to provide you with typing practice along with metrics to allow you to measure your progress.

### 2. 왜 필요한가

‘Typing Practice — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/2-Intermediate/Typing-Practice-App.md` 원문 “Typing Practice”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# Typing Practice

**Tier:** 2-Intermediate

Some things are so obvious they can be easily overlooked. As a developer 
your ability to type quickly and accurately is one factor that influences 
your development productivity. The objective of the Typing Practice app is
to provide you with typing practice along with metrics to allow you to
measure your progress.

Typing practice displays a word which you must then type within a specific
interval of time. If the word is incorrectly typed it stays on
screen and the time interval remains the same. But when the word is correctly 
typed a new word is displayed and the time interval is slightly reduced.

Hopefully, this repetitive practice will help you improve both your typing
speed and accuracy.

## User Stories

-   [ ] User can see the time interval words must be typed in displayed in 
the app window.
-   [ ] User can see the number of successful attempts and the number of total
attempts in a score box.
-   [ ] User can click a 'Start Practice' button to start the practice session.
-   [ ] User can see the prompt word displayed in a text box.
-   [ ] User can begin typing the word in a text input box.
-   [ ] User can see the letters that have been typed flash if an incorrect
letter is entered and the text input box will be cleared.
-   [ ] User can see the a message adjacent to the text input box indicating
the user should try again if an incorrect letter is entered.
-   [ ] User can see the number of total attempts incremented in the score box.
-   [ ] User can see a congratulations message if the word is correctly typed.
-   [ ] User can see the time interval words must be typed decremented by a
small amount if the word is correctly typed.
-   [ ] User can see the number of successful attempts incremented in the score
box if the word was correctly typed.
-   [ ] User can click a 'Stop Practice' button to stop the practice session.

## Bonus features

-   [ ] User can hear a unique audible tone signalling when a new word is 
displayed, a word is correctly entered, or an incorrect letter is typed in
the word.
-   [ ] User can login to the app
-   [ ] User can see cumulative performance statistics across all of his/her
practice sessions.

## Useful links and resources

- [keydown](https://developer.mozilla.org/en-US/docs/Web/Events/keydown)
- [setInterval](https://developer.mozilla.org/en-US/docs/Web/API/WindowOrWorkerGlobalScope/setInterval)

## Example projects

[Twiddler Typing Tutor](http://twiddler.tekgear.com/tutor/twiddler.html)

### 8. 인출 체크포인트

- [ ] ‘Typing Practice — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘Typing Practice — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘Typing Practice — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/2-Intermediate/Typing-Practice-App.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/2-Intermediate/Typing-Practice-App.md

---

## TCP 혼잡 제어와 흐름 제어

- **ID**: `net.tcp-congestion-control` · **난이도**: ★★★★☆ · **빈출**: 5/5 · **품질**: curated
- **English**: Congestion Control, Flow Control, Slow Start, AIMD, Congestion Window, BBR

### 1. 한 줄 핵심 정의

TCP는 수신자의 버퍼를 넘지 않도록 흐름 제어를 하고, 네트워크 혼잡을 피하기 위해 혼잡 윈도(cwnd)를 조절하는 혼잡 제어를 수행한다. 전송량은 cwnd와 수신 윈도 중 작은 값으로 제한된다.

### 2. 왜 필요한가

패킷 손실과 지연은 네트워크가 혼잡하다는 신호다. TCP가 속도를 어떻게 올리고 내리는지 알아야 처리량 저하, 버퍼블로트, 고지연 네트워크의 성능 문제를 이해할 수 있다.

### 3. 내부 동작 메커니즘

1. **흐름 제어**: 수신자는 `rwnd`로 남은 버퍼 크기를 알려준다. 송신자는 확인 응답 없이 `min(cwnd, rwnd)`만큼만 보낸다.
2. **Slow Start**: 연결 초기에 cwnd를 1 MSS에서 시작해 ACK마다 지수적으로 증가시킨다. ssthresh에 도달하면 혼잡 회피로 전환한다.
3. **Congestion Avoidance(AIMD)**: cwnd를 RTT마다 1 MSS씩 선형 증가시키고, 손실이 감지되면 크게 줄인다.
4. **Fast Retransmit/Fast Recovery**: 중복 ACK 3개를 받으면 타임아웃을 기다리지 않고 재전송하고 cwnd를 절반으로 줄인다.
5. **RTO**: 재전송 타임아웃은 RTT 측정값과 편차로 계산한다.
6. **현대 알고리즘**: CUBIC은 손실 기반, BBR은 대역폭과 RTT를 모델링해 지연 기반으로 동작한다. BBR은 버퍼블로트 환경에서 처리량이 좋지만 공정성 논쟁이 있다.
7. **Nagle/지연 ACK**: 작은 패킷을 모아 보내 지연을 줄이지만, 상호작용 지연을 늘릴 수 있어 `TCP_NODELAY`를 사용한다.

### 4. 비교와 트레이드오프

| 구분 | 흐름 제어 | 혼잡 제어 |
| :--- | :--- | :--- |
| 보호 대상 | 수신자 버퍼 | 네트워크 |
| 신호 | rwnd | 손실, RTT, ECN |
| 조절 | 수신 윈도 | cwnd |
| 예 | zero window | slow start, AIMD |

### 5. 코드 예시

```bash
# 혼잡 제어 알고리즘 확인/변경
sysctl net.ipv4.tcp_congestion_control
sysctl net.ipv4.tcp_available_congestion_control
# 현재 연결의 cwnd, rtt, 재전송 확인
ss -tin
```

`ss -tin`의 `cwnd`, `rtt`, `retrans` 값으로 병목이 손실인지 지연인지 추정할 수 있다.

### 6. 흔한 오개념

- **오개념**: TCP는 손실이 없으면 무한정 빠르게 보낸다.
  - **실제**: cwnd와 rwnd, 그리고 혼잡 회피 정책에 따라 증가 속도가 제한된다. 고지연·고대역폭 네트워크에서는 BDP만큼 윈도가 커져야 처리량이 나온다.
- **오개념**: 패킷 손실은 항상 네트워크 혼잡 때문이다.
  - **실제**: 무선 링크 오류, NIC 드롭, 잘못된 MTU, 방화벽 등 다양한 원인이 있다. 손실 기반 혼잡 제어는 이를 혼잡으로 오판할 수 있다.
- **오개념**: 수신 윈도와 혼잡 윈도는 같은 것이다.
  - **실제**: rwnd는 수신자 버퍼 여유, cwnd는 네트워크 혼잡 추정이다. 실제 전송량은 둘 중 작은 값으로 제한된다.

### 7. 엣지 케이스

- 버퍼블로트는 큰 라우터 버퍼가 RTT를 키워 상호작용 지연을 망친다. ECN/AQM이 완화한다.
- QUIC은 TCP의 HOL 블로킹을 줄이기 위해 스트림별 손실 복구를 한다.
- MTU discovery 실패는 큰 패킷이 조용히 드롭되는 PMTUD black hole을 만든다.

### 8. 인출 체크포인트

- [ ] 흐름 제어와 혼잡 제어의 보호 대상을 구분했는가
- [ ] Slow Start와 AIMD의 증가/감소 방식을 설명했는가
- [ ] 손실 기반과 지연 기반 혼잡 제어의 차이를 설명했는가

### 9. 원문 근거

- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md
- `papers-we-love/README.md` — https://github.com/papers-we-love/blob/HEAD/README.md

---

## TLS 1.3 핸드셰이크와 HTTPS

- **ID**: `net.tls-https` · **난이도**: ★★★★☆ · **빈출**: 5/5 · **품질**: curated
- **English**: TLS 1.3, HTTPS, Certificate, Key Exchange, AEAD, Forward Secrecy

### 1. 한 줄 핵심 정의

TLS는 인증서로 서버 신원을 확인하고, (EC)DHE로 세션 키를 합의한 뒤 AEAD로 암호화·무결성을 제공하는 전송 계층 보안 프로토콜이다. HTTPS는 HTTP를 TLS 위에 올린 것이다.

### 2. 왜 필요한가

도청·변조·중간자 공격을 막으려면 암호화만으로는 부족하고 신원 인증과 키 합의가 필요하다. TLS 1.3의 1-RTT/0-RTT, forward secrecy, 인증서 체인을 이해해야 HTTPS 장애와 보안 설정을 다룰 수 있다.

### 3. 내부 동작 메커니즘

1. **ClientHello**: 지원 TLS 버전, 암호 스위트, key_share, SNI를 보낸다.
2. **ServerHello**: 선택한 암호 스위트와 key_share를 보내고, 이 시점부터 핸드셰이크 트래픽 키가 파생된다.
3. **인증서와 CertificateVerify**: 서버 인증서 체인과 핸드셰이크 서명을 보내 신원을 증명한다.
4. **Finished**: 양쪽이 핸드셰이크 전체의 해시로 키를 검증한다. TLS 1.3은 기본 1-RTT다.
5. **애플리케이션 데이터**: AEAD(AES-GCM/ChaCha20-Poly1305)로 암호화와 무결성을 동시에 제공한다.
6. **Key Exchange**: ECDHE는 임시 키를 사용해 forward secrecy를 제공한다. 서버 개인키가 유출되어도 과거 세션은 복호화할 수 없다.
7. **0-RTT**: 이전 세션 티켓으로 첫 요청을 즉시 보낼 수 있지만 replay 공격 위험이 있어 멱등 요청에만 제한해야 한다.
8. **인증서 검증**: 체인, 만료, 도메인 이름(SAN), 폐기 상태(OCSP/CRL), 신뢰 루트를 확인한다.

### 4. 비교와 트레이드오프

| 구분 | TLS 1.2 | TLS 1.3 |
| :--- | :--- | :--- |
| 핸드셰이크 | 2-RTT | 1-RTT (0-RTT 옵션) |
| 키 교환 | RSA/ECDHE 혼용 | ECDHE 전용 |
| 암호 | CBC/RC4 허용 | AEAD만 |
| Forward secrecy | 선택 | 기본 |
| 압축 | 허용 | 제거 |

### 5. 코드 예시

```bash
# 인증서 체인과 만료 확인
openssl s_client -connect example.com:443 -servername example.com -showcerts
# TLS 버전/암호 스위트 확인
openssl s_client -connect example.com:443 -tls1_3
# curl로 HTTP/2 + TLS 정보
curl -vI https://example.com
```

운영에서는 HSTS, OCSP stapling, TLS 1.2+ 최소 버전, 안전한 암호 스위트를 사용한다.

### 6. 흔한 오개념

- **오개념**: HTTPS는 콘텐츠를 암호화하므로 서버가 항상 안전하다.
  - **실제**: 전송 구간만 보호한다. 서버 측 취약점, XSS, 잘못된 인증서 검증, 0-RTT replay 등 다른 공격면은 남는다.
- **오개념**: TLS 1.3도 RSA 키 교환을 쓴다.
  - **실제**: TLS 1.3은 (EC)DHE 기반 키 교환만 허용해 forward secrecy를 기본 제공한다. RSA는 서명 인증에만 쓰일 수 있다.
- **오개념**: 인증서가 유효하면 중간자 공격이 불가능하다.
  - **실제**: 클라이언트가 체인과 호스트명을 제대로 검증해야 한다. 사설 루트, 프록시, 잘못된 라이브러리 설정은 MITM을 가능하게 한다.

### 7. 엣지 케이스

- SNI는 평문 ClientHello에 노출될 수 있어 ECH(Encrypted Client Hello)가 도입되고 있다.
- 인증서 자동 갱신(ACME) 실패는 만료 장애로 이어진다.
- 상호 TLS(mTLS)는 클라이언트 인증서까지 요구해 서비스 간 인증에 쓴다.

### 8. 인출 체크포인트

- [ ] TLS 1.3 핸드셰이크의 주요 메시지와 1-RTT 이유를 설명했는가
- [ ] 인증서 검증과 키 교환의 역할을 구분했는가
- [ ] Forward secrecy와 0-RTT replay 위험을 설명했는가

### 9. 원문 근거

- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md
- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## I/O 멀티플렉싱: select · poll · epoll

- **ID**: `net.epoll-io-multiplexing` · **난이도**: ★★★★☆ · **빈출**: 4/5 · **품질**: curated
- **English**: I/O Multiplexing, select, poll, epoll, kqueue, Event Loop, Readiness

### 1. 한 줄 핵심 정의

I/O 멀티플렉싱은 하나의 스레드가 여러 파일 디스크립터의 준비 상태를 감시해, 준비된 것만 처리함으로써 연결마다 스레드를 만들지 않고 대량 연결을 다루는 기법이다.

### 2. 왜 필요한가

C10K 문제처럼 연결 수가 많아지면 연결당 스레드는 스택 메모리와 컨텍스트 스위치 비용으로 한계에 부딪힌다. epoll/kqueue 기반 이벤트 루프는 Node.js, Nginx, Redis 등 고성능 서버의 핵심이다.

### 3. 내부 동작 메커니즘

1. **select**: fd_set 비트마스크를 매 호출마다 복사하고 FD_SETSIZE(보통 1024) 제한이 있다. O(n) 스캔.
2. **poll**: pollfd 배열로 fd 제한을 없앴지만 여전히 매 호출마다 전체 배열을 스캔한다.
3. **epoll**: `epoll_create`로 관심 목록을 커널에 등록하고, `epoll_ctl`로 추가/수정/삭제한다. `epoll_wait`는 준비된 이벤트만 반환한다.
4. **Level-triggered(LT)**: 준비 상태가 유지되는 동안 계속 이벤트가 온다. 읽지 않아도 다음 호출에서 다시 알려준다.
5. **Edge-triggered(ET)**: 상태 변화 시 한 번만 알려준다. 반드시 `EAGAIN`까지 읽거나 써야 하며, 그렇지 않으면 이벤트를 놓친다.
6. **epoll은 모든 fd에 대해 O(1)에 가깝게 동작**하지만, 등록/해제와 이벤트 처리 자체는 비용이 있다. 파일 fd는 epoll에서 항상 준비 상태로 간주되어 디스크 I/O에는 부적합하다.
7. **이벤트 루프**: 준비된 fd를 non-blocking으로 읽고, 콜백/코루틴을 재개한다. CPU-bound 작업이 루프를 막지 않도록 워커로 분리한다.

### 4. 비교와 트레이드오프

| 구분 | select | poll | epoll |
| :--- | :--- | :--- | :--- |
| fd 제한 | FD_SETSIZE | 없음 | 없음 |
| 매 호출 복사 | 있음 | 있음 | 없음(등록 유지) |
| 이벤트 탐색 | O(n) | O(n) | 준비된 것만 |
| 트리거 | LT | LT | LT/ET |
| 플랫폼 | POSIX | POSIX | Linux |

### 5. 코드 예시

```c
int epfd = epoll_create1(0);
struct epoll_event ev = { .events = EPOLLIN | EPOLLET, .data.fd = listen_fd };
epoll_ctl(epfd, EPOLL_CTL_ADD, listen_fd, &ev);

struct epoll_event events[64];
while (1) {
  int n = epoll_wait(epfd, events, 64, -1);
  for (int i = 0; i < n; i++) {
    if (events[i].data.fd == listen_fd) accept_clients(epfd);
    else handle_read(events[i].data.fd); // EAGAIN까지 읽기
  }
}
```

### 6. 흔한 오개념

- **오개념**: epoll을 쓰면 어떤 I/O든 빨라진다.
  - **실제**: 네트워크 소켓의 준비 상태 감시에 적합하다. 디스크 파일은 항상 ready로 취급되어 epoll 이점이 없고, 비동기 파일 I/O는 io_uring/AIO가 필요하다.
- **오개념**: Edge-triggered는 Level-triggered보다 항상 좋다.
  - **실제**: ET는 EAGAIN까지 읽는 규율이 필요하고 구현 실수가 많다. LT는 단순하고 안전하다. 처리량과 정확성 요구에 따라 선택한다.
- **오개념**: 이벤트 루프는 멀티코어를 자동으로 활용한다.
  - **실제**: 한 루프는 한 스레드에서 실행된다. 코어를 활용하려면 여러 워커/프로세스로 샤딩하거나 스레드 풀을 붙여야 한다.

### 7. 엣지 케이스

- `accept`한 소켓은 non-blocking으로 설정해야 이벤트 루프가 멈추지 않는다.
- `EPOLLONESHOT`은 이벤트를 한 번만 받아 스레드 풀에서 안전하게 처리할 때 쓴다.
- thundering herd를 줄이려면 `SO_REUSEPORT`나 `EPOLLEXCLUSIVE`를 고려한다.

### 8. 인출 체크포인트

- [ ] select/poll/epoll의 확장성 차이를 설명했는가
- [ ] LT와 ET의 차이와 ET 사용 시 주의점을 설명했는가
- [ ] 이벤트 루프가 CPU-bound 작업에 취약한 이유를 설명했는가

### 9. 원문 근거

- `the-book-of-secret-knowledge/README.md` — https://github.com/the-book-of-secret-knowledge/blob/HEAD/README.md
- `huihut/interview/README.md` — https://github.com/huihut/interview/blob/HEAD/README.md

---

## My Podcast Library — 설계 요구사항

- **ID**: `net.my-podcast-library-설계-요구사항-ouzj` · **난이도**: ★★★★☆ · **빈출**: 1/5 · **품질**: imported
- **English**: Podcast Library, Podcast Library

### 1. 한 줄 핵심 정의

In the GitHub Status and Podcast Directory you learned what web scraping is and how you can use it as an alternative data source when API's and backend databases aren't available. The My Podcast Library app merges your newfound knowledge of web scraping with your frontend skills to extend the simple Podcast Directory app into something more complex and useful.

### 2. 왜 필요한가

‘My Podcast Library — 설계 요구사항’은(는) florinpop17/app-ideas의 `Projects/3-Advanced/MyPodcast-Library-app.md` 원문 “My Podcast Library”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.

### 3. 내부 동작 메커니즘

# My Podcast Library

**Tier:** 3-Advanced

In the [GitHub Status](../1-Beginner/GitHub-Status-App.md) and [Podcast Directory](../2-Intermediate/Podcast-Directory-App.md) you learned what web scraping is and how you can
use it as an alternative data source when API's and backend databases aren't
available. The _My Podcast Library_ app merges your newfound knowledge of 
web scraping with your frontend skills to extend the simple Podcast Directory
app into something more complex and useful.

The goal of _My Podcast Library_ is to build a more personalized library of
your favorite podcasts and episodes. In this app you'll use
[Puppeteer](https://github.com/GoogleChrome/puppeteer) and
[Podbean](https://www.podbean.com) to create an app to maintain your
personal library of podcasts.

This project is described in detail by the following user stories, but feel
free to use your imagination.

## User Stories

### Favorite Podcast Display

-   [ ] User can see their favorite podcasts in a tabular display area
-   [ ] User can see the message 'No podcasts added yet' in watermark format
in this area if no podcasts have been added.
-   [ ] User can see an overview of each favorite podcast that has been added
in this area. This includes the podcast icon, it's name, and the number of 
most recent episodes.
-   [ ] User can click on the podcast icon to display a page containing a list
of the most recent episodes.

### Favorite Podcast Entry
-   [ ] User can see a '+' button at the top of the favorite podcast area with
the hover text 'Add a new podcast'
-   [ ] User can click the '+' button to display a popup panel to allow a new
favorite podcast added. This panel contains an input area containing a text
input box for the podcasts page on Podbean (e.g. 
[Techpoint Charlie](https://www.podbean.com/podcast-detail/k76vd-8adc7/Techpoint-Charlie-Podcast)), a 'Save' button, and a 'Cancel' button.
-   [ ] User can click the 'Save' button to validate the URL and add the 
podcast to the favorite podcast area.
-   [ ] User can see a warning message if the url doesn't start with 
```https://www.podbean.com/podcast-detail/``` or if navigating to the page
results in a 404 error.
-   [ ] User can see valid URLs for favorite podcasts retained across sessions.
-   [ ] User can click the 'Cancel' button to discard any data and dismiss the
popup.

### Most Recent Episodes for a Podcast Page
-   [ ] User can see a table of podcast episodes
-   [ ] User can see rows in this table showing a clickable episode icon, the
title of the episode, the date it was originally broadcast, and a heart icon
button to mark it as a favorite.
-   [ ] User can scroll through the list
-   [ ] User can click on the episode icon to display that episodes page on
the Podbean web site.
-   [ ] User can click on an episode's heart icon to mark it as a favorite.
-   [ ] User can click on an episode's heart icon to remove it as a favorite.
-   [ ] User can see the table sorted with most recent episodes at the top, 
followed by those previously marked as favorites.
-   [ ] User can see favorite episodes persist across sessions.

## Bonus features

### Episode Ratings
-   [ ] User can see 5 star icons with each episode that denotes how the user
rates it. 
-   [ ] User may click stars from left-to-right to rate an episode. Stars are
filled or changed to a new color when clicked.
-   [ ] User may change a rating by clicking on the stars from right-to-left
to deselect them.
-   [ ] User can see the list of favorite episodes on the page sorted in
descending rating sequence.

### Searching & Hashtags
-   [ ] User can enter a freeform hashtag with an episode on the most recent
episodes page. This hashtag does not need to be predefined.
-   [ ] User can see a search box on the main page and a 'Search' button
-   [ ] User can enter hashtags in the search box to display a page of episodes
from any podcast with the same format as the most recent episodes page.
-   [ ] User can click on a cancel button on the search results page to return
to the main page.
 
## Useful links and resources

- [Puppeteer](https://github.com/GoogleChrome/puppeteer)
- [Web Scraping with a Headless Browser: A Puppeteer Tutorial](https://www.toptal.com/puppeteer/headless-browser-puppeteer-tutorial)
- [querySelectorAll](https://developer.mozilla.org/en-US/docs/Web/API/ParentNode/querySelectorAll)

## Example projects

N/a

### 8. 인출 체크포인트

- [ ] ‘My Podcast Library — 설계 요구사항’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가
- [ ] ‘My Podcast Library — 설계 요구사항’의 내부 동작을 순서대로 설명할 수 있는가
- [ ] ‘My Podcast Library — 설계 요구사항’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가

### 9. 원문 근거

- `florinpop17/app-ideas/Projects/3-Advanced/MyPodcast-Library-app.md#L1` — https://github.com/florinpop17/app-ideas/blob/HEAD/Projects/3-Advanced/MyPodcast-Library-app.md

---
