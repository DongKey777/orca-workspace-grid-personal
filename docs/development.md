# 개발과 배포 전 확인

저장소 루트에서 실행합니다. Orca CLI가 설치된 Mac이 필요합니다. 플러그인의 단위 테스트도 사용자 계정 권한으로 코드를 실행하므로 소스를 먼저 확인하세요.

```sh
node tools/vendor/editor.mjs --check
node tools/vendor/worker.mjs --check
orca plugin types .
orca plugin validate .
orca plugin check .
orca plugin test .
node tools/vendor/verify.mjs
node tools/vendor/commands.mjs --check
node tools/vendor/monaco.mjs
node tools/vendor/rich.mjs
node tools/vendor/md-verify.mjs
python3 -B -m unittest tools.test_release
python3 -B tools/release.py --check
```

[스트리밍 코드](vendor.md), [Monaco](monaco.md), [Markdown 편집기](rich.md) 문서에서 원본 버전과 빌드 방법을 확인할 수 있습니다. `.orca/` 안의 타입 정의는 Orca가 생성하며 저장소에 포함하지 않습니다.

[워커 재빌드](worker.md) 절차에 따라 소스와 실행 파일이 일치하는지 확인하세요.

## 세션 정렬

Orca 1.4.311의 이름 비교, 최근 활동 보정, 에이전트 활동 우선순위, PR 그룹과 수동 이동 함수는 `tools/vendor/commands.mjs`로 가져옵니다. [기준 소스](vendor.md)와 그 의존성을 준비한 뒤 `node tools/vendor/commands.mjs ../orca`로 원본과 비교하세요. 생성물을 바꿀 때만 `--write`를 붙이고 워커와 편집기를 다시 빌드하세요.

`node tools/session-order.test.cjs`는 패키지에 들어가는 편집기를 사용합니다. `GRID_SOURCE=1`을 지정하면 소스에서 바로 빌드합니다. 변경·추가·빈 칸과 왼쪽 목록에서 같은 입력의 순서를 비교하고, 다른 창에서 설정이 바뀌는 경우와 검색 결과에서 수동으로 옮기는 경우도 검사합니다.

## 화면 테스트

`node tools/session-indicator.test.cjs`는 제목 왼쪽의 점이 하나만 보이는지, 다른 칸을 보거나 스크롤을 올렸을 때 답변 완료와 읽음이 구분되는지 검사합니다. 실시간 답변과 지연된 응답이 섞일 때도 확인합니다.

`tools/ui-smoke.cjs`는 모의 세션을 사용합니다. 브라우저 네트워크를 차단한 상태에서 연결 건너뛰기, 세션 선택, 파일 열기, 첨부 미리보기, 한글 조합 중 전송 방지와 배치 복원을 확인합니다.

```sh
npm ci --prefix tools/browser --ignore-scripts --no-audit --no-fund
export NODE_PATH="$PWD/tools/browser/node_modules"
node tools/browser/node_modules/playwright/cli.js install chromium
node tools/file-actions.test.cjs
node tools/image-recovery.test.cjs
node tools/file-preview.test.cjs
node tools/composer-input.test.cjs
node tools/transcript.test.cjs
node tools/agent-feed.test.cjs
node tools/agent-history.test.cjs
node tools/find-agents.test.cjs
node tools/tool-reuse.test.cjs
node tools/shell-window.test.cjs
node tools/visual.test.cjs
node tools/rail.test.cjs
node tools/visible-workspaces.test.cjs
node tools/plus.test.cjs
node tools/tabs.test.cjs
node tools/shortcuts.test.cjs
node tools/ime-boundaries.test.cjs
node tools/arrangement.test.cjs
node tools/motion.test.cjs
node tools/session-tree.test.cjs
node tools/creation.test.cjs
node tools/session-order.test.cjs
node tools/session-indicator.test.cjs
node tools/ui-smoke.cjs
```

`tools/agent-history.test.cjs`는 하위 에이전트가 한 줄로 합쳐질 때 읽던 위치와 최신 답변이 유지되는지 확인합니다. `tools/agent-feed.test.cjs`와 `tools/find-agents.test.cjs`는 작업을 펼치거나 검색할 때의 기록 조회, 취소와 재시도를 검사합니다.

`tools/tabs.test.cjs`는 초안과 전송 상태, 탭 이동과 복원, 창 사이의 동기화를 확인합니다. 탭을 키보드로 전환한 뒤에는 캐시에서 빠진 채팅의 입력창이 메모리에서 해제되는지도 검사합니다. `tools/shortcuts.test.cjs`는 한글 조합을 모사해 마지막 글자가 원래 채팅에 남는지 확인합니다.

이미 Chromium이 설치돼 있다면 `CHROME_PATH`에 실행 파일을 지정할 수 있습니다. 실제 Orca에서 확인할 때는 빈 테스트 프로필과 테스트용 세션을 사용하세요. 프로젝트별로 같은 이름의 파일을 만들고 각 칸에서 올바른 파일과 줄이 열리는지, Grid로 돌아온 뒤 배치가 유지되는지 확인하세요.

`tools/ime-boundaries.test.cjs`는 Chrome의 조합 입력을 사용해 일시적인 목록 누락, 대화 교체, 문서 재통지와 권한 변경을 검사합니다. `tools/ui-smoke.cjs`는 첫 키, 전송 응답과 검색창 포커스, 질문 갱신 및 전송 중 복구를 검사합니다. macOS의 실제 한글 입력기 전환은 별도로 확인해야 합니다.

`tools/tool-reuse.test.cjs`는 최근 100행의 경계가 이동할 때 명령 표시, 검색, 펼침 상태와 소유자 변경을 확인합니다. `tools/shell-window.test.cjs`는 패키지의 편집기에서 이전 기록을 요청할 때 새 경계에 맞는 커서를 받고, 조회가 거절되면 다시 시도할 수 있는지 검사합니다.

## 응답 속도 비교

브라우저 테스트를 준비한 뒤 기존 버전과 현재 작업 폴더의 빌드를 비교합니다. 현재 폴더의 소스를 고쳤다면 먼저 `node tools/vendor/editor.mjs ../orca --write`로 편집기를 다시 빌드하세요. `../orca`는 esbuild 0.28.2를 설치한 Orca 소스 폴더입니다.

```sh
baseline="$(mktemp -d)"
git archive v0.18.30 | tar -x -C "$baseline"
GRID_RESULTS=test-results/mixed GRID_COUNTS=1,2,6 node tools/browser/benchmark.cjs "$baseline" . 5
```

각 창 구성에서 두 빌드의 실행 순서를 매번 바꿔 5회씩 측정합니다. 모의 세션 108개 중 각 칸에 97개 기록을 불러오고, 답변을 18번 갱신한 뒤 한글 입력과 세션 전환을 확인합니다. 사용자 계정이나 실제 대화는 사용하지 않습니다.

긴 대화에서는 마지막 몇 턴이 먼저 그려집니다. `tools/motion.test.cjs`는 위로 스크롤할 때 읽던 위치가 유지되는지, 검색에서 첫 답변도 찾을 수 있는지 확인합니다. 읽지 않은 메시지가 있는 칸의 링크를 누르는 중에 출력이 늘어도 클릭과 드래그 취소가 구별돼야 합니다. 8분할에서는 본문과 초안 요청 순서, 가려진 탭의 구독 해제와 복귀 후 갱신, 동작 줄이기 설정도 검사합니다. 탭 복귀 시 표시 요청의 응답을 지연시키거나 중단해 이력 조회가 재개되는지도 확인합니다.

한 줄이 10,000자를 넘는 등 Markdown 표시 한도를 넘어선 답변은 일반 텍스트로 이어집니다. `tools/transcript.test.cjs`는 이 경계에서 선택한 글과 원문이 유지되는지 검사합니다. `tools/tool-reuse.test.cjs`는 브라우저가 이미 줄바꿈한 부분을 재사용할 때도 경계를 넘는 검색과 복사, 너비와 글자 크기 변경, 양방향 문자 추가를 확인합니다.

`runs.json`의 시간 단위는 밀리초입니다. `first.ready`는 모든 칸에 마지막 메시지가 보이고 입력할 수 있을 때까지 걸린 시간입니다. 모델 버튼까지 준비되는 시간을 비교하려면 각 실행의 `readyButtons.extra`를 더하세요. `streamSync`는 한 번의 동시 갱신을 처리한 시간의 중앙값이고, `stream.TaskDuration`은 측정 구간 전체에서 브라우저 메인 스레드가 작업한 시간입니다. 네트워크나 모델의 응답 대기 시간은 포함하지 않습니다.

`GRID_MIXED=0`은 일반 문장만 추가합니다. CPU 프로파일과 DOM 변경 횟수는 `GRID_TRACE=1`로 별도 폴더에 기록하세요. 추적 중에는 측정값이 달라집니다. CI에서는 답변 누락과 순서, 스크롤, 초안 복원을 확인하며 시간에 따른 합격 기준은 두지 않습니다.

### 답변을 받으면서 칸 너비 바꾸기

```sh
baseline="$(mktemp -d)"
git archive v0.18.24 | tar -x -C "$baseline"
GRID_RESULTS=test-results/resize GRID_COUNTS=3,8 GRID_SAMPLES=9 GRID_INTERACTIONS=1 node tools/browser/benchmark.cjs "$baseline" . 5
```

전체 기록을 펼친 뒤 구분선을 36번 움직입니다. 그동안 여섯 번에 걸쳐 모든 칸에 답변을 추가하고, 두 차례 키보드로 글자를 입력합니다. 마지막 너비, 입력 내용, 답변 순서와 하단 위치가 정확한지 확인합니다. 3분할은 1,762×940, 8분할은 2,240×940 CSS 픽셀에서 실행합니다.

`runs.json`에서 `resize.frames`는 연속한 두 애니메이션 프레임 사이의 시간입니다. `resize.applied`는 직전 포인터 이동부터 브라우저가 크기 변화를 알리기까지의 시간입니다. 둘 다 밀리초로 기록합니다. 창을 실제로 그리는 하드웨어와 모델의 응답 시간은 측정하지 않습니다. 다른 앱의 사용량에 따라 값이 달라질 수 있으므로 각 실행의 중앙값과 범위를 함께 비교하세요.

### 실시간 응답에서 지연 구간 찾기

위 벤치마크는 편집기에 `grid.changed`를 직접 보냅니다. 실제 답변은 그 전에 Orca의 구독과 Grid 워커를 거칩니다. 워커는 여러 칸에 함께 들어온 변경을 12ms 동안 모읍니다. [Orca의 게시 한도](https://github.com/stablyai/orca/blob/6c21a7f1b26fa222553c9dbaffd73342982b6369/src/shared/plugins/workers/plugin-panel-bridge-protocol.ts#L19-L22)를 지키기 위해 알림 사이에 최소 56ms를 둡니다. 같은 대화에서 기록을 다시 읽어야 하는 변경이 반복되면 134ms 안에 들어온 변경을 합칩니다.

`worker/stream-delivery.test.mjs`는 모의 시계로 게시 간격과 마지막 알림을 검사합니다. `worker/live-append.test.mjs`는 새 내용이 없는 이벤트가 답변을 끊는지 확인합니다. `tools/ui-smoke.cjs`의 `inFlightAppends`는 기록 조회를 86ms 늦추고 그사이에 도착한 글자가 누락되거나 두 번 표시되는지 확인합니다.

## 배포 전 소스 검사

Personal은 [GitHub 직접 설치](guide.md#github에서-설치하기)로 배포합니다. Orca는 Git 트리에서 플러그인을 읽습니다. `.gitattributes`는 소스 압축본에서 설치에 필요한 `orca-plugin.json`을 제외합니다. 릴리스에 별도 설치 파일을 첨부하지 않습니다.

새 버전을 배포할 때 `orca-plugin.json`의 버전을 먼저 올리고, 예정한 태그로 `python3 -B tools/release.py --check --tag vX.Y.Z`를 실행하세요. `vX.Y.Z`는 실제 태그로 바꾸세요. 이 명령은 태그를 만들지 않습니다. 버전과 기본 배치, 실행 파일, 라이선스 고지를 확인한 뒤 검증을 마친 커밋에 태그를 붙이세요. Orca CLI와 Grid 0.18.36 이하는 태그가 공개된 시점부터 새 버전을 찾을 수 있습니다.

도구가 Git 인덱스와 작업 파일에서 개인 경로, 인증 정보로 보이는 문자열, 심볼릭 링크를 검사합니다. 검사만으로 모든 민감한 정보를 찾을 수는 없습니다. 공개 전에 실제 변경 사항과 이미지도 직접 검토하세요.

## 정식 릴리스 알림 보내기

실시간 알림을 켠 GitHub 설치본에만 쓰는 절차입니다. 평소에는 사용자별 서버나 발송 프로세스를 운영할 필요가 없습니다. 알림을 보내지 않아도 Grid는 GitHub에서 새 릴리스를 확인합니다.

1. `worker/release-config.mjs`에는 Pusher Channels의 공개 앱 키와 클러스터만 둡니다. 공개 채널은 누구나 구독할 수 있습니다. 발송용 `PUSHER_APP_ID`와 `PUSHER_APP_SECRET`은 배포 환경에서만 제공하세요. 비밀 키를 코드, 인자, 로그, Git 저장소에 넣지 마세요.
2. `node tools/announce-release.mjs --tag vX.Y.Z`로 태그와 보낼 메시지 형식을 미리 확인하세요. 이 명령은 오프라인으로 동작합니다.
3. 검증이 끝난 버전을 GitHub의 최신 정식 릴리스로 공개한 뒤, 알림을 보내려면 `node tools/announce-release.mjs --tag vX.Y.Z --send`를 한 번 실행하세요. 명령은 매니페스트, 최신 공개 릴리스, 가장 높은 정식 태그를 대조합니다. 버전이 다르거나 모호하면 발송하지 않습니다.
4. Pusher 응답을 확인할 수 없다면 다시 실행하기 전에 대시보드의 **Debug Console**에서 해당 이벤트를 확인하세요. 알림 실패 때문에 릴리스를 다시 만들 필요는 없습니다.

채널 `personal-grid-releases`의 `release.changed` 이벤트에는 `refresh-` 뒤에 공개 릴리스 ID를 붙인 값만 담습니다. 워커는 GitHub에 직접 확인한 버전만 표시합니다. 실제 발송 없이 발송 도구를 검사하려면 `node --test tools/announce-release.test.mjs`를 실행하세요.
