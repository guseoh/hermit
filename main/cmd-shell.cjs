// .cmd·.bat 실행(S1 §10.6 `shell: true` spawn 인수 점검).
// Node는 CVE-2024-27980 패치 뒤 .cmd·.bat을 shell 없이 띄우지 않는다. shell: true면 명령과 인수를 공백으로 이어 cmd.exe /d /s /c "…"에
// 넘기므로, 따옴표 없는 경로는 공백에서 잘리고 `&`·`|` 같은 글자가 있으면 다른 명령이 실행된다.
// 그래서 경로를 큰따옴표로 감싸고, 따옴표 안에서도 cmd가 해석하는 `%`(환경 변수 펼침)와 `"`·줄바꿈이 든 경로는 거절한다.
// 인수는 호출하는 쪽이 고정 플래그와 허용 목록으로 검사한 값만 넣는다.
function cmdShellSpawn(file) {
  const command = String(file ?? '');
  if (!/\.(?:cmd|bat)$/i.test(command)) return { command, shell: false };
  if (/["%\r\n\0]/.test(command)) throw new Error('실행 파일 경로에 쓸 수 없는 글자(", %, 줄바꿈)가 있습니다: ' + command);
  return { command: '"' + command + '"', shell: true };
}

module.exports = { cmdShellSpawn };
