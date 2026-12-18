# 포트폴리오 복기 (롱숏 매매 복기 도구)

내 PC에서만 돌아가는 매매 복기 프로그램. 증권사 파일을 가져와 날짜별 포트폴리오를 재구성하고, 매매마다 각주(전략·기술명·생각)를 달고, 전략별 승률과 최근 적중률을 점검한다.

## 실행
1. Python 3.10 이상 설치 (설치 시 "Add python.exe to PATH" 체크). 추가 패키지 없음.
2. 증권사 CSV를 `inbox/` 폴더에 넣는다.
3. `복기 열기.bat` 더블클릭 → 브라우저에서 `http://127.0.0.1:8765`

명령어로는 `python tj.py import`, `python tj.py serve`.

## 데이터는 저장소에 없음
매매내역·DB·노트(`data/`, `inbox/`, `notes/`, `*.csv`, `*.db`)는 `.gitignore`로 제외되어 GitHub에 올라가지 않는다. 다른 PC로 옮길 때는 이 폴더들을 USB 등으로 직접 복사한다.

## 문서
- `DESIGN.md` 설계서 (§0이 현재 상태)
- `CLAUDE.md` Claude Code 작업 규칙
- `설계도.html` 비전공자용 그림 설명
