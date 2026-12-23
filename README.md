# CPXpert — 배포 가이드 (운영자용)

이 저장소는 **한 번만 배포하면 됩니다.** 유저는 각자 Firebase 프로젝트를 만들 필요가 없고,
배포된 주소에 가입만 하면 됩니다.

사이트 주소는 **https://cpxpert.web.app** (Firebase Hosting) 입니다.

## 기능 한눈에 (2026-12-23 기준)

| 기능 | 어디서 | 하는 일 |
|---|---|---|
| AI 환자 면담 | 면담 탭 | 국시 CPX 주제의 AI 표준화환자와 문진·진찰·설명. 지시문(이름·나이·활력징후)은 면담 화면에 고정 |
| 연습 / 시험 모드 | 면담 시작 화면 | 시험 모드는 방금 받은 답만 보이고 평가 뒤에 전체 공개 |
| 시간 제한·알림 소리 | 면담 시작 화면 | 10·12·15분. 끝나기 2분 전과 끝날 때 짧은 소리와 진동 (`docs/chime.js`) |
| 말로 면담 | 면담 화면 | 🎤 음성 입력, 환자 목소리 읽어 주기, 말로만 면담(자동 보내기·다시 듣기). 모두 브라우저 안에서 처리 (`docs/voice.js`, `docs/neuralVoice.js`) |
| 항목별 채점·대화 확인 보정 | 평가 창 | 병력 60·진찰 20·관계 20. AI 마크를 대화와 맞춰 다시 계산 (`docs/scoring.js`, 워커에 사본) |
| 임상추론 코칭 | 평가 창 | 감별진단·검사·처치·설명·놓친 단서·다음엔 다섯 칸 조언, 점수와 무관 (`docs/coaching.js`) |
| 놓친 항목 예시 질문 | 평가 창·기록 상세·친구 연습 | X·△ 항목 아래에 아직 묻지 않은 질문과 이유를 접어서 표시. 공부 자료의 면담 순서에서 고르고 AI 는 안 씀 (`docs/askExamples.js`) |
| 놓친 항목 카드 | 공부 탭·평가 창·홈 | X·△ 받은 항목을 간격 반복 카드로 복습. 진도는 브라우저와 계정(`flashState/{uid}`)에 함께 저장 (`docs/flashcards.js`, `docs/flashSync.js`) |
| 공부 가이드 | 공부 탭 | 주제별 감별표·채점표 항목·진찰 방법 카드, 나쁜 소식 전하기 SPIKES 가이드 (`docs/study/`, 워커 카드에서 자동 생성) |
| 공부 자료 파일로 받기 | 공부 탭 | 주제 하나, 또는 ICM 대비 10개 묶음의 요약본(질문·비교표·진찰·검사와 치료)을 Word(.docx)로 받거나 인쇄 창에서 PDF 로 저장 (`docs/studyDoc.js`, 라이브러리 없음) |
| 친구 연습 | 홈·면담 시작 화면 | AI 없이 사람이 환자·채점자. 학생 기기는 방 코드로 `door.html` 의 지시문만 봄 (`docs/friend.js`) |
| 기록·분석 | 기록·분석 탭 | 회차별 점수·면담 내용, .md/PDF 내려받기, 주제별 성적 추이 |
| ICM 대비 모의고사 | 홈 (관리자 스위치) | 시험 범위 주제 2문제 연속 면담 (실험 기능) |
| 게임 | 위쪽 "게임" | MedMantle·길 건너 친구들·테트리스·2048, 랭킹 |

유저용 안내는 사이트 안 **이용 방법** 화면(설정 → 이용 방법)에 있습니다. 기능을 바꾸면 그 화면도 함께 고칩니다.

전체 구조:

```
브라우저 (cpxpert.web.app)          Cloudflare Worker (cpx-worker)         Firebase
  면담·채점 화면  ──면담 요청──▶   AI 환자 연기·채점                  Auth + Firestore
  (음성은 기기 안에서 처리)          Workers AI → Gemini → OpenRouter
       │                            D1 에 면담 세션·사용량
       └──── 로그인 계정으로 기록을 직접 씀 ─────────────────────────▶  records/{id}
```

예전에는 Claude Code 플러그인의 Stop 훅이 워커로 결과를 올렸지만, 플러그인은 2026-11 에 폐기했습니다.
아래 일부 절(데이터 구조의 `source: plugin`, 연결 코드 등)에는 그 시절 설명이 남아 있습니다.

---

## 0. 필요한 도구

| 무엇을 | 어떻게 |
|---|---|
| 웹앱 호스팅 | **Firebase Hosting** — `docs/` 나 `firebase.json` 이 `main` 에 합쳐지면 `deploy-hosting.yml` 이 테스트 뒤 자동 배포 |
| Firestore 규칙·색인 | `firestore.rules`·`firestore.indexes.json` 이 `main` 에 합쳐지면 `deploy-rules.yml` 이 자동 배포 |
| Cloudflare 워커 | cpx-worker 저장소의 `main` 에 합쳐지면 그쪽 GitHub Actions 가 자동 배포 |

셋 다 **`main` 에 머지하는 것이 곧 운영 배포**입니다. 워커 쪽 사정은 cpx-worker 저장소의 README 를 보세요.
사이트와 워커를 함께 고쳤으면 사이트를 먼저 합칩니다(예전 워커와도 돌아가게 만들어 둡니다).

### 손으로 배포해야 할 때 (CLI)

자동 배포가 막혔을 때 씁니다. 작업 PC에는 firebase-tools 를 깔아뒀습니다(2026-08-28).

```bash
firebase deploy --only firestore:rules,firestore:indexes
```

이 저장소 최상단에서 실행하면 `.firebaserc` 의 프로젝트(`cpx-tracker`)로 갑니다.
규칙만/색인만 따로 올리려면 `--only firestore:rules` 또는 `--only firestore:indexes`.

처음 한 번은 로그인이 필요합니다 (브라우저가 열립니다):

```bash
firebase login
```

호스팅은 Firebase Hosting 사이트 `cpxpert` (https://cpxpert.web.app) 입니다. `docs/` 를 바로 올립니다:

```bash
firebase deploy --only hosting
```

옛 GitHub Pages 주소(github.io)는 새 주소로 넘기기만 합니다.

**자동 배포 (2026-12-02~):** `main` 에 `docs/` 나 `firebase.json` 변경이 합쳐지면 GitHub Actions
(`.github/workflows/deploy-hosting.yml`)가 `node --test` 를 통과한 뒤 위 명령을 대신 돌립니다. 비밀값 `FIREBASE_SERVICE_ACCOUNT` 의
서비스 계정에 **Firebase Hosting 관리자** 역할이 있어야 합니다. 급할 때는 위 명령을 손으로 돌려도 됩니다.

> 설치 위치는 `~/.firebase-cli/` 이고 `~/bin/firebase` 래퍼로 부릅니다.
> 전역 설치(`npm i -g`)는 npm prefix 가 Program Files 라 관리자 권한이 필요해서 피했습니다.
> 이 PC의 node 는 한컴 번들 경로에만 있어서 래퍼가 PATH 를 직접 잡아줍니다.
> 다른 PC에서는 node 를 깔고 `npm i -g firebase-tools` 하면 그만입니다.

아래 콘솔 수동 절차(1-5, 1-6)는 CLI를 못 쓸 때의 대안으로 남겨둡니다.
콘솔에서 손으로 고쳤다면 이 저장소의 `firestore.rules` / `firestore.indexes.json` 에도 같은 내용을 반영하세요.

---

## 1. Firebase 콘솔 세팅

https://console.firebase.google.com 에 구글 계정으로 접속합니다.

### 1-1. 프로젝트 만들기
**프로젝트 추가** → 이름 입력(예: `cpx-tracker`) → Google 애널리틱스는 **사용 안 함**으로 두면 됩니다.

### 1-2. Authentication 켜기
**빌드 → Authentication → 시작하기 → Sign-in method** 탭 →
**이메일/비밀번호** 선택 → **사용 설정** 켜고 저장. (하단 "이메일 링크"는 끈 채로.)

### 1-3. Firestore 만들기
**빌드 → Firestore Database → 데이터베이스 만들기**

- 위치: **asia-northeast3 (서울)** — 한 번 정하면 못 바꿉니다
- 모드: **프로덕션 모드**로 시작 (1-5에서 우리 규칙으로 덮어씁니다)

### 1-4. 웹 앱 등록해서 설정값 얻기
**⚙️ 프로젝트 설정 → 일반** → 아래로 스크롤 → **내 앱** → 웹 아이콘 `</>`
→ 닉네임 아무거나 → **앱 등록**. 이런 객체가 나옵니다:

```js
const firebaseConfig = {
  apiKey: "AIza...",
  authDomain: "cpx-tracker-xxxx.firebaseapp.com",
  projectId: "cpx-tracker-xxxx",
  ...
};
```

이 값을 `docs/app.js` 맨 위 `firebaseConfig` 에 붙여넣습니다.

> **이 값은 비밀이 아닙니다.** 웹앱을 열면 누구나 볼 수 있는 공개 식별자이고,
> 실제 접근 통제는 보안 규칙이 합니다. 그대로 커밋해도 됩니다.
> `apiKey` 와 `projectId` 는 3단계 워커 설정에도 씁니다.

### 1-5. 보안 규칙 붙여넣기
**Firestore Database → 규칙** 탭 → 편집기 내용을 전부 지우고
이 저장소의 [`firestore.rules`](firestore.rules) 내용을 그대로 붙여넣기 → **게시**.

### 1-6. 복합 색인 만들기 — 빠뜨리면 목록이 안 뜹니다

**Firestore Database → 색인 → 복합** 탭 → **색인 만들기**

| 항목 | 값 |
|---|---|
| 컬렉션 ID | `records` |
| 필드 1 | `uid` — 오름차순 |
| 필드 2 | `createdAt` — 내림차순 |
| 쿼리 범위 | 컬렉션 |

빌드에 몇 분 걸립니다. 상태가 "사용 설정됨"이 될 때까지 기다리세요.

> **단일 필드 예외는 만들 필요가 없습니다.** Firestore는 모든 필드를 자동 색인하고
> 색인 항목 하나는 7.5KiB가 상한이라, 긴 전사를 문자열 그대로 넣으면 쓰기가 거부됩니다.
> 원래는 콘솔에서 색인 예외를 만들어 피하는데, 콘솔 UI가 세 토글을 모두 끄는 걸
> 허용하지 않는 경우가 있습니다. 그래서 **긴 텍스트를 1500자씩 잘라 배열로 저장**하도록
> 코드에서 처리했습니다. 조각마다 색인이 잡히고 각 조각이 상한 아래라 예외가 필요 없습니다.
> 수동 콘솔 작업이 하나 줄어들어, 나중에 프로젝트를 다시 만들 때도 반복하지 않아도 됩니다.

### 1-7. 요금제는 Spark(무료) 그대로 두기
Blaze로 올리라는 안내가 보여도 **올리지 마세요.** Spark에서는 한도를 넘으면 요금이 청구되는 대신
기능이 멈춥니다. 이 프로젝트는 Cloud Functions를 안 쓰므로 Blaze가 필요 없습니다.

---

## 2. 설정값 채우기

| 파일 | 바꿀 것 |
|---|---|
| `docs/app.js` | `firebaseConfig` — 1-4에서 복사한 값 |
| `docs/app.js` | `OWNER_UID` — 관리자 uid. `firestore.rules` 의 `ownerUid()` 와 같아야 합니다 |

---

## 3. 웹앱 올리기 — Firebase Hosting

사이트 주소는 **https://cpxpert.web.app** 입니다. `docs/` 폴더를 그대로 올리며, `main` 에 합치면 자동으로 배포됩니다(0장).
같은 사이트의 `/medmantle/` 은 메드맨틀 저장소가 올리므로, 배포할 때 지금 올라가 있는 파일을 받아 함께 올립니다.

옛 주소(지우지 마세요 — 이미 공유된 링크가 죽지 않게 새 주소로 넘기기만 합니다):

- **https://cpx-practice.github.io** — 이 저장소의 GitHub Pages (Settings → Pages, 브랜치 `main` / 폴더 `/docs`)
- `raphael4040-ash.github.io/cpx-tracker` — 안내 페이지만 남긴 옛 저장소의 Pages

### 3-1. 승인된 도메인 추가 — 빠뜨리면 로그인이 안 됩니다

`cpxpert.web.app` 은 Firebase 가 처음부터 넣어 줍니다. 다른 주소를 쓰게 되면 Firebase 콘솔 → **Authentication → Settings →
승인된 도메인** → **도메인 추가**에서 그 주소를 넣으세요. (옛 주소 `cpx-practice.github.io`·`raphael4040-ash.github.io` 는
남겨 둡니다.)

이걸 안 하면 사이트는 뜨는데 로그인만 `auth/unauthorized-domain` 으로 막힙니다.
원인을 짐작하기 어려운 실패라, 주소를 또 옮길 일이 있으면 이 단계를 먼저 하세요.

---

## 4. 데이터 구조

### `reports/{id}`
| 필드 | 용도 |
|---|---|
| `uid`, `nickname`, `email` | 누가 보냈는지. 관리자가 목록만 보고 알 수 있게 함께 남깁니다 |
| `text` | 제보 내용 (2000자 이내) |
| `page`, `agent` | 보고 있던 탭과 브라우저. 재현용이고 폼 아래에 무엇을 보내는지 적어뒀습니다 |
| `status` | `open` 또는 `done`. 관리자만 바꿉니다 |

제보에는 이미지 한 장을 붙일 수 있습니다 (파일 선택 또는 본문 칸에 Ctrl+V).
이미지는 `reportImages/{reportId}` 에 따로 들어가고, 목록에는 안 오며 "이미지 보기" 를 누를 때만 가져옵니다.

Cloud Storage 는 쓰지 않습니다. 이 프로젝트에는 버킷이 만들어져 있지 않고(설정에 이름만 있습니다),
새로 켜면 요금제 문제가 걸립니다. 대신 브라우저에서 긴 변 1600px·JPEG 로 줄인 뒤
1500자씩 조각내어 Firestore 에 담습니다 — 기록 전사와 같은 방식입니다.
5MB 짜리 PNG 스크린샷이 100KB 안팎으로 줄어듭니다. 한도를 못 맞추면 저장하지 않고 그렇게 말합니다.

유저는 자기가 낸 제보만 보고, 관리자는 전부 봅니다. 승인 대기 중이어도 제보는 됩니다 —
못 쓰는 사람이 제일 할 말이 많기 때문입니다. 상태 변경과 삭제는 관리자만 할 수 있습니다.

### `users/{uid}`
| 필드 | 용도 |
|---|---|
| `nickname`, `email` | 표시용 |
| `consentTranscript` | 문진 전사 저장 동의 여부. 이 값이 켜져 있을 때만 브라우저가 전사를 함께 저장합니다 |
| `tokenVersion` | 연결 코드 무효화용. 올리면 이전 코드가 거부됨 |

### `records/{id}`
| 필드 | 용도 |
|---|---|
| `uid`, `source` | 소유자, `web`(웹 면담·친구 연습). 옛 기록에는 `plugin`(플러그인 자동 업로드, 2026-11 까지)과 `manual`(직접 입력)이 섞여 있습니다 |
| `topic`, `totalScore`, `historyScore`, `peScore`, `ppiScore`, `grade`, `note` | 점수와 총평 |
| `evaluationChunks` | 채점 결과 원문. 1500자씩 잘린 문자열 배열 (최대 50조각) |
| `transcriptChunks` | 문진 전사. 동의한 경우에만 채워짐. 1500자씩 잘린 배열 (최대 500조각) |
| `transcriptTruncated` | 전사가 잘렸는지 |

`*Chunks` 는 웹앱에서 `join("")` 으로 다시 이어붙여 보여줍니다.
긴 문자열을 그대로 넣으면 색인 항목 상한(7.5KiB)에 걸려 쓰기가 실패하기 때문에 조각내어 저장합니다.

---

### 사용 안내

유저용 안내는 사이트 안 **이용 방법** 화면(설정 → 도움말, `docs/index.html` 의 `viewPair`)에 있습니다.
플러그인 시절의 PDF 설명서(`docs/cpx-manual.pdf`, 원본 `manual/cpx-manual.html`)는 웹 면담과 맞지 않아
2026-11-30 내렸습니다 — 필요하면 git 기록에서 되살립니다.

---

### 웹앱 파일 구성

| 파일 | 하는 일 |
|---|---|
| `docs/index.html` | 화면 뼈대. 홈 / 면담 / 공부 / 기록 / 분석 / 게임 / 친구 연습 / 오류 제보 / 이용 방법 / 설정 (+관리자) |
| `docs/app.js` | Firebase 인증·구독, 기록 표, 검색·필터·정렬, 기록 상세 모달, 테마 토글, 관리자 화면 |
| `docs/analytics.js` | 분석 탭 — 영역별 성취율, 케이스별 점수(검색·범위·정렬, 펼치면 회차와 성적 추이) |
| `docs/export.js` | 기록 한 건을 마크다운으로 바꾸고 파일로 내려주기 |
| `docs/image.js` | 제보에 붙일 이미지를 브라우저에서 줄이고 조각내기 |
| `docs/topics.js` | 케이스 뱅크 목록(58개)과 이름 맞추기 |
| `docs/style.css` | 색 토큰(라이트/다크), 컴포넌트, 좁은 화면 대응 |
| `docs/interview.js` | 면담 화면(시작 설정·대화·진찰·평가 요청). 지시문은 `doorView.js`, 결과 창은 `evalView.js` |
| `docs/scoring.js` | 채점 규칙 원본(대화 확인 보정). 워커 `src/shared/scoring.js` 는 이 파일의 사본 |
| `docs/coaching.js` | 평가문의 "임상추론 코칭" 다섯 칸을 찾아 그리기 |
| `docs/studyDoc.js` | 공부 자료 → 문서 블록 → Word 파일·인쇄용 HTML |
| `docs/askExamples.js` | 놓친 항목 아래 "이렇게 물어보세요" — 공부 자료에서 아직 안 물은 질문 고르기 |
| `docs/study.js`, `docs/flashcards.js` | 공부 탭과 놓친 항목 카드(간격 반복). 진도는 localStorage 와 계정에 함께 두고 `docs/flashSync.js` 가 합침 |
| `docs/voice.js`, `docs/neuralVoice.js` | 음성 입력·환자 목소리·말로만 면담 (Web Speech API, WebGPU 기기는 고품질 목소리) |
| `docs/chime.js` | 시간 제한 2분 전·끝 알림 소리 |
| `docs/friend.js`, `docs/friendView.js`, `docs/door.html` | 친구 연습(관찰자 채점)과 학생용 지시문 쪽 |
| `docs/home.js`, `docs/game.js` | 홈 화면, 게임 화면 |

면담이 끝나면 브라우저가 로그인한 계정으로 기록을 직접 씁니다(`docs/evalRecord.js`). "직접 입력하기" 폼은 2026-08-29 에 뺐습니다.

`analytics.js` 는 Firestore 를 직접 만지지 않습니다. `app.js` 가 넘겨준 기록 배열만 받아 계산하므로,
집계 로직은 브라우저 없이도 노드에서 그대로 불러 검증할 수 있습니다.

분석 탭은 기록 탭의 필터를 타지 않고 항상 전체 기록으로 그립니다.

케이스별 점수 표는 케이스 뱅크 58개를 전부 한 줄씩 냅니다. 해본 케이스는 누르면 회차별 점수가
펼쳐지고 회차마다 "면담 보기" 로 채점 결과와 문진 전사를 볼 수 있습니다. 안 해본 케이스는
"미실시" 로 흐리게 한 줄만 남습니다 — 커버리지를 따로 두지 않고 이 표가 겸합니다.
검색창에 케이스 이름을 넣으면 한 건만 띄울 수 있고, 표기가 조금 달라도(공백·괄호·슬래시) 찾습니다.
검색창을 누르면 58개 케이스 이름이 선택지로 뜹니다(`<datalist>`).

### 케이스를 펼치면 회차와 성적 추이가 나옵니다

왼쪽에 회차별 점수(각 회차마다 "면담 보기"), 오른쪽에 그 케이스의 성적 추이입니다.
추이는 그래프가 아니라 회차별 막대입니다 — 한 케이스의 회차 수는 보통 한 자릿수라
선 그래프로 그릴 만한 양이 아니고, 막대 길이와 "첫 회 58 → 최근 88 (+30)" 한 줄이면
방향이 읽힙니다. 1회뿐이면 그렇다고 적습니다.

한때 여기에 "자주 놓친 항목"(채점 원문에서 X·△ 를 긁어 집계)이 있었습니다. 2026-08-29 에
성적 추이로 바꾸면서 `docs/evaluation.js` 와 함께 뺐습니다 — 되살리려면 git 이력에 있습니다.
그 기능은 채점 원문의 표 형식에 기대는 반면 추이는 점수 필드만 쓰므로, 형식이 흔들려도 깨지지 않습니다.

### 면담 내려받기 — .md 와 PDF

기록 상세 모달 오른쪽 위에 `.md` 와 `PDF` 버튼이 있습니다.

`.md` 는 `CPX_가슴통증_2026-08-29.md` 로 바로 저장됩니다. 제목·일시·점수·채점 결과·문진 전사가
한 파일에 담깁니다. 전사는 줄바꿈이 곧 뜻이라 코드 블록에 넣는데, 전사 안에 백틱 울타리가 있으면
블록이 거기서 닫히므로 가장 긴 것보다 한 칸 긴 울타리를 씁니다. 점수 전달용 `cpx-record` 블록은 뺍니다.

`PDF` 는 브라우저 인쇄 대화상자를 엽니다 — 거기서 대상을 "PDF로 저장"으로 고르면 됩니다.
jsPDF 류로 직접 만들지 않은 이유는 한글입니다. 그런 라이브러리는 한글 폰트를 통째로 실어야 하고
(수 MB) 안 실으면 글자가 깨집니다. 인쇄는 의존성이 없고, 글자가 선택·검색되는 PDF 가 나옵니다.
대신 저장 위치와 파일명을 사용자가 고르는 단계가 하나 낍니다.

인쇄용 규칙은 `style.css` 의 `@media print` 에 있습니다. 화면에서는 채점 결과와 문진 전사가
탭으로 갈려 있지만 인쇄물에는 둘 다 담깁니다 — `app.js` 가 인쇄 직전 `<html>` 에 `.printing` 을
붙였다가 끝나면 뗍니다. 숨은 탭의 `.hidden`(`display:none !important`)을 이기려고
`#paneScript.hidden` 처럼 id 를 끼워 특이도를 올려 뒀으니, 선택자를 줄이면 인쇄가 깨집니다.

회차마다 "면담 보기" 옆에 삭제 버튼이 있습니다. 기록이 쌓이면 내 기록 목록에서 하나씩
찾아 지우기가 번거로워, 케이스별로 모아 본 자리에서 바로 지울 수 있게 했습니다.
확인 창에 어떤 케이스의 언제 몇 점짜리인지 적어 보여줍니다.

"면담 보기" 가 띄우는 모달은 기록 탭이 쓰는 것과 같은 것입니다. `app.js` 가
`renderAnalytics(rows, { onOpenRecord })` 로 여는 함수를 넘겨주므로 `analytics.js` 는
모달 마크업을 몰라도 됩니다.

### `docs/topics.js` 는 워커 쪽 목록과 짝입니다

커버리지는 기록의 `topic` 문자열을 케이스 뱅크 이름에 맞춰 셉니다. 그 목록이 `docs/topics.js` 의
`TOPICS` 이고, 원본은 워커 저장소의 `refs/topics.md` 입니다.
**워커에서 케이스를 더하거나 이름을 바꾸면 `topics.js` 도 같이 고쳐야** 합니다.
안 고치면 그 기록은 커버리지에서 빠지고, 분석 탭 커버리지 패널 아래에
"케이스 뱅크에서 이름을 찾지 못한 기록" 으로 이름이 그대로 표시됩니다 — 어긋난 걸 알아채라고 남긴 표시입니다.

표기가 조금 흔들리는 정도(공백·괄호·슬래시 차이)는 자동으로 흡수하고, 그걸로도 안 되는 흔한 다른 이름은
각 항목의 `aliases` 에 넣어 같은 케이스로 셉니다 (예: `흉통` → `가슴통증`).

### 색

색은 전부 `style.css` 맨 위 CSS 변수입니다. 라이트 값을 `:root` 에 두고, OS 다크 설정과
사용자 토글(`html[data-theme]`) 두 경우에 다시 덮어씁니다. 화면 밝기는 자동 / 밝게 / 어둡게 세 가지로
돌아가며 `localStorage` 에 남습니다.

`--viz-1` ~ `--viz-4` 는 점수 밴드(<70 / 70 / 80 / 90+)에 쓰는 단일 색상 순서 램프이고,
두 모드 모두 명도 단조·단계 간격·배경 대비 검사를 통과시킨 값입니다. 눈대중으로 바꾸지 마세요.

## 5. 한계

- 기록 **수정**은 막혀 있습니다(삭제만 가능). 규칙에서 `allow update: if false`.
- 대시보드가 `onSnapshot` 실시간 구독이라 유저가 수백 명대로 늘면 하루 5만 읽기 한도에
  먼저 닿습니다. 그때는 1회성 조회 + 페이지네이션으로 바꾸세요.
- 학생이 스스로 탈퇴하는 기능은 없습니다. 관리자 화면의 "기록 모두 삭제"와 "삭제"(승인 안 된 계정만)가 기록·프로필·복습 카드
  상태·게임 랭킹을 지웁니다. 다음은 남으니 요청이 오면 콘솔에서 직접 지우세요: 로그인 계정(Authentication, 이메일),
  오류 제보(`reports`·`reportImages`, 이메일 포함), 계정에 저장한 API 키(워커 D1 `cpx-store` 의 `aikeys:{uid}`).
- 규칙과 색인을 콘솔에서 손으로 고쳤다면 이 저장소의 `firestore.rules`·`firestore.indexes.json` 에도 옮겨 적으세요.
  다음 자동 배포가 저장소의 내용으로 덮어씁니다.
