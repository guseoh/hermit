// 메인 프로세스를 세운 뒤 본문과 정리(finally)에서 모두 명령을 보낸다. 둘 다 시간을 넘겨 실패해야 한다.
module.exports = async ({ evaluate, fs, path, profile, sleep }) => {
  try {
    fs.writeFileSync(path.join(profile, 'stall-now'), '');
    await sleep(1000);
    await evaluate('"본문 명령"');
  } finally {
    await evaluate('"정리 명령"');
  }
};
