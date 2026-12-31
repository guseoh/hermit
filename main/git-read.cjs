// `git branch --show-current`는 스스로 실패하면 128·129와 까닭 글을 남긴다. 말없는 코드 1은 git이 밖에서 끝난 것
// (Windows에서 프로세스를 강제로 끝내면 이 모양이다)이라, 실패라는 답이 아니라 답을 받지 못한 것이다.
function endedOutside(args, error) {
  return args[0] === 'branch' && args[1] === '--show-current' && args.length === 2 &&
    error?.code === 1 && !error.signal && !error.killed && !error.stdout && !error.stderr;
}

// 읽기만 하는 그 명령에 한해 한 번만 다시 묻는다. 또 끝나면 그 오류를 그대로 던진다.
async function runGit(args, run) {
  try { return await run(); }
  catch (error) {
    if (!endedOutside(args, error)) throw error;
    return run();
  }
}

module.exports = { runGit, endedOutside };
