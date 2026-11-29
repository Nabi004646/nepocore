import {number as num, select, text, form, result, n} from './ui.mjs';
import {durationSeconds, formatDuration} from './advanced-core.mjs';
import {table} from './collections/shared.mjs';

export function concreteOrder(raw, allowance, bagLiters, loads) {
  const total = raw * loads * (1 + allowance / 100);
  return {total, bags:Math.ceil(total * 1000 / bagLiters), yards:total / 0.764554857984};
}

export function concrete(mount,out) {
  const fields = [
    select('shape','Shape',[['slab','Slab / rectangular footing'],['cylinder','Cylinder']],'slab'),
    num('length','Length (m)',5,.01,1000),num('width','Width (m)',4,.01,1000),
    num('depth','Depth / height (m)',.12,.001,1000),num('diameter','Diameter (m)',.4,.001,100),
    num('allowance','Extra allowance (%)',5,0,100),num('pieces','Number of identical pours',1,1,10000,1),
    num('yield','Mixed yield per bag (liters, see bag label)',15,.01,1000),
  ];
  const f = form(mount,fields,v=>{
    const area = v.shape === 'slab' ? +v.length * +v.width : Math.PI * (+v.diameter/2)**2;
    const raw = area * +v.depth;
    const r = concreteOrder(raw,+v.allowance,+v.yield,+v.pieces);
    result(out,{label:'Total volume with allowance',value:n(r.total)+' m³',
      details:[['One pour before allowance',n(raw)+' m³'],['All pours before allowance',n(raw * +v.pieces)+' m³'],
        ['Volume in liters',n(r.total*1000)+' L'],['Volume in cubic yards',n(r.yards)+' yd³'],
        ['Whole bags at entered yield',n(r.bags)]],copy:n(r.total)+' m³ / '+r.bags+' bags',
      note:'Bag estimate rounds up and uses the mixed yield you enter. Volume only; no structural or mix specification.'});
  },{label:'Calculate concrete volume'});
  function syncShape(){
    for(const id of ['length','width','diameter']){
      const el=f.elements[id], hidden=(id==='diameter') !== (f.elements.shape.value==='cylinder');
      el.disabled=hidden;el.closest('.field').hidden=hidden;
    }
  }
  f.elements.shape.addEventListener('change',syncShape);
  f.addEventListener('reset',()=>requestAnimationFrame(syncShape));syncShape();
}

export function solar(mount,out) {
  const fields = [num('kw','Panel capacity (kW)',3,.01,100000),num('sun','Peak sun hours per day',4,.1,12),
    num('ratio','Performance ratio (%)',80,1,100),num('days','Days in period',30,1,366,1),
    num('compare','Second system capacity to compare (kW)',4,.01,100000),
    {...num('usage','Electricity use over this period (kWh, optional)','',.01,1e12),required:false}];
  form(mount,fields,v=>{
    const perKW=+v.sun * +v.ratio/100;
    const daily=+v.kw * perKW, production=daily * +v.days, alternative=+v.compare * perKW * +v.days;
    const details=[['Daily output',n(daily)+' kWh'],['Entered days',v.days],['Formula','kW × peak sun hours × performance ratio'],
      ['Difference for second system',n(alternative-production)+' kWh']];
    if(v.usage) details.push(['Generation as share of entered usage',n(production/+v.usage*100)+'%']);
    result(out,{label:'Estimated generation for the period',value:n(production)+' kWh',details,
      html:table(['Period','First system (kWh)','Second system (kWh)'],[[1,daily,+v.compare*perKW],[+v.days,production,alternative]].filter((_,i)=>i===0||+v.days!==1).map(([days,a,b])=>[days+' day'+(days===1?'':'s'),n(a),n(b)])),
      copy:n(production)+' kWh',note:'Both scenarios use your entered sun hours and performance ratio. Generation and consumption can occur at different times.'});
  },{label:'Estimate generation'});
}

export function swim(mount,out) {
  const fields=[num('distance','Swim distance (m)',1000,1,100000),text('time','Elapsed time (HH:MM:SS)','00:25:00'),
    select('pool','Pool length (m)',[25,50],25),num('target','Target swim distance (m)',1500,1,100000)];
  form(mount,fields,v=>{
    const seconds=durationSeconds(v.time);
    if(!(seconds>0))throw Error('Enter a positive swim time.');
    const perM=seconds/+v.distance, goal=+v.target, pace=formatDuration(perM*100).replace(/^00:/,'');
    const marks=[...new Set([+v.pool,100,200,400,800,goal].filter(m=>m<=goal))].sort((a,b)=>a-b);
    result(out,{label:'Pace per 100 m',value:pace,details:[['Time per pool length',n(perM*+v.pool)+' sec'],
      ['Pool lengths',n(+v.distance/+v.pool)],['Average speed',n(1/perM)+' m/s'],
      ['Projected target time',formatDuration(perM*goal)],['Pace per 100 yd',formatDuration(perM*91.44).replace(/^00:/,'')]],
      html:table(['Distance','Cumulative time at this pace'],marks.map(m=>[m+' m',formatDuration(perM*m)])),
      copy:pace+' / 100 m; '+goal+' m in '+formatDuration(perM*goal)});
  },{label:'Calculate swim pace'});
}

export function interest(mount,out) {
  const fields=[num('principal','Principal',100000,0,1e15),num('rate','Annual interest (%)',6,0,1000),
    num('years','Term',2,0,2400),select('termUnit','Term unit',[['years','Years'],['months','Months']],'years'),
    num('compare','Annual rate to compare (%)',7,0,1000),select('currency','Currency',['NPR','USD','EUR','GBP','INR','AUD','KRW'],'NPR')];
  form(mount,fields,v=>{
    const years=+v.years/(v.termUnit==='months'?12:1);
    if(years>200)throw Error('Choose a term up to 200 years or 2,400 months.');
    const money=x=>v.currency+' '+Number(x).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2});
    const principal=+v.principal,earned=principal*+v.rate/100*years,comparison=principal*+v.compare/100*years;
    result(out,{label:'Interest earned',value:money(earned),details:[['Starting principal',money(principal)],['Final balance',money(principal+earned)],['Interest difference at comparison rate',money(comparison-earned)]],
      html:table(['Annual rate','Interest over term','Final balance'],[[v.rate,earned],[v.compare,comparison]].map(([rate,growth])=>[rate+'%',money(growth),money(principal+growth)])),
      copy:money(earned),note:'Simple interest uses the starting principal throughout. The comparison uses the same principal and term.'});
  },{label:'Calculate simple interest'});
}
