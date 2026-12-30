import {encore} from './encore.mjs';

// The opt-in flight switch owns only these settings. Preserve the pilot's
// display resolution, frame generation, look, controls and world overrides.
export function switchFlight(display,quality,enable,plugin=encore){
  const {win}=display.context, game=win.wjm, store=win.localStorage;
  const key=game.displayKey('flight'), backup=key+'.previous';
  if(game.flight===enable)return quality;
  const grid='wjm.rtx40.nrGrid';
  const work=plugin.loaded&&plugin.workload;
  let profile;
  if(enable){
    const nr=work?.after&&work.percent&&plugin.passes
      ? {percent:work.percent,enabled:work.enabled,passes:plugin.passes,grid:store.getItem(grid),restore:plugin.resolution}:null;
    const saved={quality,clouds:game.cloudMode,linked:game.linkClouds,nr};
    if(nr&&!display.setNRTarget(720,{enabled:true,passes:1}))return null;
    store.setItem(backup,JSON.stringify(saved));
    profile={quality:display.state.srSupported?2:quality,clouds:0,linked:true};
  }else{
    try{profile=JSON.parse(store.getItem(backup))}catch{}
    if(![0,1,2,3,4].includes(profile?.quality)||![0,1,2].includes(profile.clouds)||typeof profile.linked!=='boolean'){
      // No valid saved profile (e.g. an explicit verification run).
      profile={quality,clouds:game.cloudMode,linked:game.linkClouds};
    }
    if(profile.nr&&work?.after){
      const {percent,enabled,passes,grid:previous,restore}=profile.nr;
      if(!plugin.setWorkload({percent,enabled,passes,restore}))return null;
      if(previous==null)store.removeItem(grid);
      else store.setItem(grid,previous);
    }
    store.removeItem(backup);
  }
  game.flight=enable;
  game.preferRenderThread?.(enable);
  store.setItem(key,enable?'1':'0');
  store.setItem(game.displayKey('quality'),String(profile.quality));
  game.setClouds(profile.clouds);
  game.setLinkClouds(profile.linked);
  display.invalidate();
  return profile.quality;
}
