import{a as l}from"./chunk-4F74Z5LO.js";var m=/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;function f(e){return String(e??"").replace(m,"")}l(f,"stripAnsi");function S(e,n=40){let i=String(e?.command||e?.label||"(\uBA85\uB839 \uC5C6\uC74C)").trim(),r=Number.isFinite(e?.exitCode)?String(e.exitCode):e?.ok===!1?"\uC2E4\uD328":e?.ok?"0":"\uC54C \uC218 \uC5C6\uC74C",t=String(e?.sourceCwd||e?.cwd||"").trim(),s=f(e?.output??"").replace(/\r\n/g,`
`).replace(/\s+$/,""),o=s?s.split(`
`):[],u=o.length>n?o.slice(-n):o,c=[`\uBA85\uB839: ${i}`,`\uC885\uB8CC \uCF54\uB4DC: ${r}`,...t?[`cwd: ${t}`]:[]].join(`
`),d=u.length?u.join(`
`):"(\uCD9C\uB825 \uC5C6\uC74C)",p=o.length>n?`\u2026 (\uC55E ${o.length-n}\uC904 \uC0DD\uB7B5, \uB05D ${n}\uC904)
`:"";return`${c}

\`\`\`text
${p}${d}
\`\`\`
`}l(S,"buildResultSendText");function h(e,{failed:n=!1,maxLines:i=6}={}){let r=f(e??"").replace(/\r\n/g,`
`).replace(/\s+$/,"");if(!r)return"";let t=r.split(`
`);return t.length<=i?t.join(`
`):n?t.slice(-i).join(`
`):t.slice(0,i).join(`
`)}l(h,"extractCardPreviewLines");function a(e){return String(e??"").replace(/\\/g,"/").replace(/^\.\//,"").trim()}l(a,"normRelPath");function w(e,n){let i=Array.isArray(e)?e:[],r=n instanceof Set?new Set([...n].map(a).filter(Boolean)):new Set((Array.isArray(n)?n:[]).map(a).filter(Boolean));if(!r.size)return{hasSessionGroup:!1,sessionFiles:[],otherFiles:i};let t=[],s=[];for(let o of i){let u=a(o?.name);u&&r.has(u)?t.push(o):s.push(o)}return{hasSessionGroup:t.length>0,sessionFiles:t,otherFiles:s}}l(w,"splitChangesBySession");function g(e,n=null){let i=Array.isArray(e)?e:[],r=new Set,t=0,s=0;for(let c of i)c?.name&&r.add(c.name),Number.isFinite(c?.added)&&(t+=c.added),Number.isFinite(c?.removed)&&(s+=c.removed);n&&({added:t,removed:s}=n);let o=t+s,u=o>0?Math.round(t/o*100):0;return{fileCount:r.size,entryCount:i.length,added:t,removed:s,addRatio:u}}l(g,"summarizeDiffTotals");function x({totals:e,ahead:n,behind:i}){return{dirty:e.files,add:e.added,del:e.removed,binary:e.binary,unknown:e.unknown,ahead:n,behind:i}}l(x,"summaryOf");function y({add:e=0,del:n=0,binary:i=0,unknown:r=0}={}){return[`\uCD94\uAC00 ${e}\uC904 \xB7 \uC0AD\uC81C ${n}\uC904`,i?`\uBC14\uC774\uB108\uB9AC ${i}\uAC1C\uB294 \uC904 \uC218 \uC5C6\uC74C`:"",r?`${r}\uAC1C\uB294 \uC904 \uC218\uB97C \uC138\uC9C0 \uBABB\uD568`:""].filter(Boolean).join(`
`)}l(y,"lineCountText");typeof window<"u"&&(window.hermitReviewRules={summarizeDiffTotals:g,summaryOf:x,lineCountText:y});export{S as a,h as b,w as c,g as d,x as e,y as f};
