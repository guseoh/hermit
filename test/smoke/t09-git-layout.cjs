// T09: Git 목록·diff 높이 배분. 80개 파일, 1024×620·1000×480에서 하단 침범 0px, 커밋 단추 클릭 가능, diff 본문 높이 확보,
// 재조회·크기 변경 뒤 경로 검색·선택·스크롤·커밋 초안 유지, 사라진 파일의 선택 해제, 긴 경로 가운데 생략.
module.exports = async ({ command, evaluate, waitFor, sleep, assert, fs, path, fixtures }) => {
  const dir = fixtures[1].cwd;
  const deep = path.join(dir, 'packages', 'very-long-workspace-package-name', 'src', 'components', 'deeply', 'nested');
  fs.mkdirSync(deep, { recursive: true });
  fs.writeFileSync(path.join(deep, 'component-with-a-long-name.tsx'), 'x');
  for (let n = 0; n < 80; n++) fs.writeFileSync(path.join(dir, 't09-' + String(n).padStart(3, '0') + '.txt'), 'fixture ' + n);
  const metrics = (width, height) => command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  try {
    // 넓은 창에서 연 오른쪽 패널은 좁아지면 터미널 80칸을 위해 접힌다(core/panel-fit.mjs). 좁은 창에서 직접 연 패널의 배치를 본다.
    await metrics(1024, 620); await sleep(400);
    await evaluate(`(()=>{
      const t=sessionTabs.get(${JSON.stringify(fixtures[1].id)});
      activateWorkAreaTab(t,false);focusWorkspacePanel(t.workArea.panel);
      openReview('changes');refreshGit(true);
      window.__hit=${require('../visible-control.cjs')};
      return true;
    })()`);
    await waitFor(() => evaluate('document.querySelectorAll("#changes-list .change-file").length>=81'), '81 files', 30000);
    // 긴 경로: 가운데 생략, 툴팁에 전체.
    const long = await evaluate(`(()=>{ const row=[...document.querySelectorAll('#changes-list .change-file')].find(r=>r.dataset.file.includes('component-with')); 
      return [row.querySelector('.change-folder').textContent.includes('…'), row.title.includes('very-long-workspace-package-name/src/components/deeply/nested')]; })()`);
    assert.deepEqual(long, [true, true]);
    await evaluate('byId("changes-list").querySelector("[data-file=\\"t09-010.txt\\"]").closest(".change-row").querySelector(".diff-preview").click();0');
    await waitFor(() => evaluate('!byId("patch-review").hidden'), 'patch visible');
    for (const [w, h] of [[1024, 620], [1000, 480]]) {
      await metrics(w, h); await sleep(400);
      await evaluate('document.querySelectorAll(".toast").forEach(t=>t.remove()); 0');   // 이전 시나리오의 알림이 단추를 가리지 않게
      const layout = await evaluate(`(()=>{
        const box=id=>byId(id).getBoundingClientRect(), bar=box('agent-usage');
        const view=byId('changes-view'), list=box('changes-list'), diff=box('patch-review'), commit=box('commit-box');
        const shown=el=>getComputedStyle(byId(el)).display!=='none'&&!byId(el).hidden;
        const overlap=(a,b)=>Math.max(0,Math.round(Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)));
        byId('commit-more').scrollIntoView({block:'nearest'});
        return { compact: view.classList.contains('compact-changes'), body: view.dataset.body,
          listDiff: shown('changes-list')&&shown('patch-review')?overlap(list,diff):0, diffCommit: shown('patch-review')?overlap(diff,commit):0,
          listCommit: shown('changes-list')?overlap(list,commit):0, commitBelowStatus: Math.max(0, Math.round(commit.bottom-bar.top)),
          commitHit: __hit(byId('commit-more')).ok, diffHeight: shown('patch-review')?Math.round(diff.height):null };
      })()`);
      console.log('T09', w, h, JSON.stringify(layout));
      assert.deepEqual([layout.listDiff, layout.diffCommit, layout.listCommit, layout.commitBelowStatus, layout.commitHit], [0, 0, 0, 0, true], w + 'x' + h);
      assert.ok(layout.diffHeight === null || layout.diffHeight >= 120, 'diff 본문 높이 ' + layout.diffHeight);
    }
    // 상태 유지: 목록 본문으로 돌아가 검색·스크롤·초안을 만든 뒤 재조회·크기 변경.
    const before = await evaluate(`(async()=>{
      const view=byId('changes-view'); if(view.classList.contains('compact-changes')) byId('changes-switch').firstElementChild.click();
      const search=document.querySelector('.changes-search'); search.value='t09-0'; search.dispatchEvent(new Event('input'));
      byId('commit-message').value='초안 T09 유지';
      const list=byId('changes-list'); list.scrollTop=120;
      await new Promise(r=>setTimeout(r,50));
      return { scroll: list.scrollTop, current: list.querySelector('.change-file[aria-current=true]')?.dataset.file };
    })()`);
    await evaluate('lastSnapshot=undefined; refreshGit(true); 0');
    await sleep(1500);
    await metrics(1024, 620); await sleep(400);
    const after = await evaluate(`(()=>{ const list=byId('changes-list');
      return { search: document.querySelector('.changes-search').value, draft: byId('commit-message').value, scroll: list.scrollTop,
        current: list.querySelector('.change-file[aria-current=true]')?.dataset.file }; })()`);
    assert.equal(after.search, 't09-0');
    assert.equal(after.draft, '초안 T09 유지');
    assert.equal(after.current, before.current);
    assert.ok(Math.abs(after.scroll - before.scroll) <= 2, '스크롤 유지 ' + before.scroll + '→' + after.scroll);
    // 스테이지 상태: 재조회·크기 변경 뒤에도 스테이징됨 묶음에 남고 초안도 그대로.
    await evaluate(`api.gitStage(reviewCwd(),['t09-005.txt']).then(()=>{lastSnapshot=undefined;return refreshGit(true);})`);
    await waitFor(() => evaluate('!!byId("changes-list").querySelector(".change-file[data-kind=staged][data-file=\\"t09-005.txt\\"]")'), 'staged row', 15000);
    await metrics(1000, 480); await sleep(300); await metrics(1024, 620); await sleep(300);
    assert.deepEqual(await evaluate('[!!byId("changes-list").querySelector(".change-file[data-kind=staged][data-file=\\"t09-005.txt\\"]"), byId("commit-message").value]'), [true, '초안 T09 유지']);
    await evaluate(`api.gitUnstage(reviewCwd(),['t09-005.txt']).then(()=>true)`);
    // 사라진 파일: 선택·diff 해제.
    fs.rmSync(path.join(dir, 't09-010.txt'), { maxRetries: 10, retryDelay: 100 });
    await evaluate('lastSnapshot=undefined; refreshGit(true); 0');
    await waitFor(() => evaluate('byId("patch-review").hidden && !byId("changes-list").querySelector(".change-file[aria-current=true]")'), 'removed file deselected', 15000);
  } finally {
    await command('Emulation.clearDeviceMetricsOverride', {});
    for (let n = 0; n < 80; n++) fs.rmSync(path.join(dir, 't09-' + String(n).padStart(3, '0') + '.txt'), { force: true, maxRetries: 10, retryDelay: 100 });
    fs.rmSync(path.join(dir, 'packages'), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await evaluate(`(()=>{ const s=document.querySelector('.changes-search'); if(s){s.value='';s.dispatchEvent(new Event('input'));} byId('commit-message').value=''; delete window.__hit; return true; })()`).catch(() => {});
  }
};
