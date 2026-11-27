# 접선 인계 (2026-11-27 새벽)

## 상태

- GitHub: https://github.com/41ways/codename-fanproj (public)
- 배포됨: https://jeopseon.41ways.workers.dev/ (Cloudflare Workers 무료 플랜, 결제 수단 없음). 실제 주소에서 비공개 방 + 봇 3명으로 한 판 끝까지 확인.
- 테스트 21개 통과 (`npm test`): 엔진 11, 방 흐름·정보 유출 10.
- 확인한 것
  - 로컬 Node 서버와 `wrangler dev`(workerd, Durable Object 코드 경로) 둘 다에서 봇 3명과 한 판 끝까지 진행
  - 팀장·요원 양쪽으로 직접 플레이
  - 새로고침 복귀, 재시작 뒤 유령 자리 정리
  - 375x812 화면에서 가로 넘침 없음

## 아침에 할 일

1. ~~저장소 만들기~~ 완료 (codename-fanproj)
2. 고친 뒤 다시 올릴 때: `/healthz`로 사람 확인 → `npx wrangler deploy`
3. 사람 둘 이상이 실제 폰으로 한 판 (봇 말고)
4. ~~norara 허브에 카드 추가~~ 완료 (norara 55faa16, 추천 1번). 아래 조각은 참고용. 추천 규칙: 새 게임은 `data-rec="1"`과 NEW, 다른 카드의 NEW는 떼고 순번을 민다.

```html
<article data-glyph="🕵️" data-cat="멀티 보드게임" data-rec="1" style="--gc:#7E1A14;--gc2:#2F6BD0" class="card">
  <div class="head"><span class="glyph" aria-hidden="true">🕵️</span><span class="name">CODE:NAME</span><span class="new">NEW</span>
    <span class="tags"><span class="tag">보드게임</span><span class="tag">4–16인</span><span class="tag">온라인</span><span class="tag">팀전</span></span></div>
  <p class="desc">빨간 팀과 파란 팀의 온라인 단어 연상 게임. 4~16인, 방 코드로 모인다.</p>
  <div class="acts">
    <a class="btn play" href="https://jeopseon.41ways.workers.dev/" target="_blank" rel="noopener noreferrer" data-ev="jeopseon-플레이">플레이</a>
    <a class="btn" href="https://github.com/41ways/codename-fanproj" data-ev="jeopseon-코드">코드</a></div>
</article>
```

## 다른 게임에서 가져온 것과 고친 것

- 가져온 것: 방마다 DO + Hibernation + storage(텔레스트레이션), 프로토콜 이름 create/join/resume/cfg/start/act/again/leave·welcome/state/err(뱅), 사람마다 따로 만든 화면과 유출 검사 테스트(다빈치), `?r=` 초대 링크, sessionStorage 토큰, 처음엔 소리 꺼짐, `?` 규칙 창, norara 링크·통계
- 고친 것
  - `webSocketClose`에서 소켓을 닫아 줌 (CLOSING 걸림 방지)
  - 서버 예외는 잡아서 알리고 상태를 다시 보냄 (방 멈춤 방지)
  - 대기실 유예 30초 뒤 정리를 storage까지 저장
  - 방장은 끊긴 지 60초가 지나야 넘어감 (새로고침 중 방장 뺏김 방지)
  - 재시작 때 소켓 없는 사람은 끊김으로 표시
  - 한 판 더 하면 판을 통째로 비움
  - 배포해도 방이 남음

## 알아 둘 것

- 팀장이 끊기면 판이 멈출 수 있다. 화면에 안내가 뜨고, 방장이 '사람들'에서 다른 팀장을 정할 수 있다. 제한 시간을 켜 두면 알아서 넘어간다.
- 낱말 묶음은 `public/words.js` 하나. 방장이 '직접'·'섞기'로 자기 낱말을 넣을 수 있다. 추가 후보 3,005개는 `docs/낱말_추가후보.txt`에 묶음별로 따로 둠(지금은 안 씀, 원작이 400개라 484개 유지).
- 그림 원본 PNG는 `raw/`에 있고 git에서 뺐다. Gemini로 만들었다.
- `artifact/`는 처음에 만든 claude.ai 아티팩트판이다. git에서 뺐다.
- 화면 시안 5개: `design/mockups.html` (claude.ai 아티팩트로도 올려 둠)
