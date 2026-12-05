# 접선

빨간 팀과 파란 팀이 자기 요원을 먼저 모두 찾는 온라인 단어 연상 게임이다. 4~16인, 방 코드로 모인다. 기기 하나로 돌려 하는 한 화면 모드도 있다.

**플레이** — https://jeopseon.41ways.workers.dev/

**코드** — https://github.com/41ways/codename-fanproj

**설명 영상** — https://www.youtube.com/watch?v=pPYGAV8MtSM (첫 화면과 규칙 창에도 링크가 있다)

## 화면 흐름

타이틀 → 방 고르기(이름, 새 방, 코드 입장, 열린 방 목록) → 대기실 → 작전판 → 결과(한 판 더)

- 대기실: 팀 고르기, 팀장 맡기, 방장 설정(채팅 허용, 게임 중 팀장 채팅 막기, 비공개 방, 제한 시간, 낱말 묶음), 자동 팀 나누기, 사람 옮기기·내보내기·방장 넘기기
- 작전판: 팀장 화면에만 카드 정체가 색 테두리로 보인다. 요원은 카드를 한 번 누르면 팀원에게 제안이 보이고, 한 번 더 누르면 뒤집힌다.
- 결과: 팀별 암호 기록과 한 번에 평균 몇 명을 찾았는지. 방장은 같은 팀장으로 또는 팀장을 돌려서 한 판 더.
- 초대 링크는 `?r=CODE`. 새로고침하면 같은 자리로 돌아온다.

## 규칙

- 낱말 카드 25장. 선공 팀 요원 9명, 후공 팀 8명, 민간인 7명, 암살자 1명.
- 팀장은 자기 차례에 단어 하나와 숫자 하나만 보낸다. 판에 있는 낱말은 그대로든 일부로든 쓸 수 없다(판에 '강'이 있으면 '낙동강'도 안 됨). 판 낱말의 일부인 말은 상대 팀장이 인정해야 보낼 수 있다.
- 요원은 숫자 + 1번까지 고를 수 있고 최소 한 번은 골라야 한다. 민간인이나 상대 요원이면 차례가 넘어가고, 암살자면 즉시 진다.
- 팀장이 표정·말·몸짓으로 단서를 흘리면 반칙. 차례가 넘어가고 상대 팀장이 자기 요원 하나와 곧바로 접선한다.
- 제한 시간을 켜면 시간이 지난 차례는 넘어간다. 보너스 접선은 자동으로 하나 고른다.

## 짜임새

```
public/            화면 (Workers 정적 파일)
  index.html       뼈대, norara 통계
  app.js           화면 — 서버가 보낸 상태를 그리기만 한다
  engine.js        규칙 엔진 (서버와 한 화면 모드가 같이 씀)
  words.js         낱말 묶음
  style.css
  img/             Gemini로 만든 그림 (webp)
src/
  index.js         /new /ws /rooms /healthz, 나머지는 정적 파일
  room.js          방 하나 = Durable Object 하나. WebSocket Hibernation, 상태는 storage에
  lobby.js         열린 방 목록 DO
  core.js          방 살림살이(드나들기·요청·시간·화면 만들기). 입출력 없음
server.js          로컬 Node 서버 (같은 core.js)
tools/bots.js      시험용 봇
test/              엔진·방 흐름·정보 유출 검사
design/            화면 시안
```

서버가 판을 결정한다. 화면은 하고 싶은 동작만 보내고(`{t:'act', a, …}`), 서버가 검사해 거절하면 이유를 돌려준다. 카드 정체(`key`)는 팀장과 판이 끝난 뒤에만 내려간다. 시드도 보내지 않는다. `test/flow.test.js`가 한 판 동안 보낸 화면을 모두 모아 새는 곳이 없는지 본다.

## 돌려 보기

```bash
npm install
npm test
node server.js 8787          # http://localhost:8787
node tools/bots.js CODE ws://localhost:8787 3
npx wrangler dev             # Cloudflare 실행 환경으로
```

## 올리기

```bash
curl -s https://jeopseon.41ways.workers.dev/healthz   # 사람이 있는지 먼저 확인
npx wrangler deploy
```

방 상태는 Durable Object storage에 있어서 배포해도 진행 중인 판이 남는다. 끊긴 사람은 다시 붙으면 같은 자리로 돌아온다. `git push`만으로는 사이트가 바뀌지 않는다.

---

접선은 비영리로 만든 팀 단어 연상 게임입니다. 게임 안의 모든 그림은 AI(Gemini)로 생성한 창작물입니다. 문의: gyolno2@naver.com
