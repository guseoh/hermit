// Serialize into the test page. A native popover escapes clipping by its ancestors.
module.exports = function visibleControl(el) {
  if (!el?.isConnected || !el.checkVisibility({opacityProperty:true,visibilityProperty:true}))
    return {ok:false,reason:'hidden'};
  const r=el.getBoundingClientRect(), y=r.top+r.height/2;
  const clip={left:0,top:0,right:innerWidth,bottom:innerHeight};
  for(let node=el;node.parentElement&&!node.matches(':popover-open,dialog:modal');){
    node=node.parentElement;
    const css=getComputedStyle(node);
    if(css.overflowX==='visible'&&css.overflowY==='visible')continue;
    const box=node.getBoundingClientRect();
    if(css.overflowX!=='visible'){
      clip.left=Math.max(clip.left,box.left+node.clientLeft);
      clip.right=Math.min(clip.right,box.left+node.clientLeft+node.clientWidth);
    }
    if(css.overflowY!=='visible'){
      clip.top=Math.max(clip.top,box.top+node.clientTop);
      clip.bottom=Math.min(clip.bottom,box.top+node.clientTop+node.clientHeight);
    }
  }
  const points=[r.left+2,r.left+r.width/2,r.right-2].map(x=>document.elementFromPoint(x,y));
  const ok=r.width>4 && r.height>4 && r.left>=clip.left-1 && r.top>=clip.top-1 &&
    r.right<=clip.right+1 && r.bottom<=clip.bottom+1 && points.every(hit=>el.contains(hit));
  return {ok,x:r.x+r.width/2,y,width:r.width,clip,hits:points.map(n=>n?.className)};
};
