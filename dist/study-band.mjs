import {form, number, select, result} from './ui.mjs';
import {rawBand} from './core.mjs';
import {table} from './collections/shared.mjs';

export function bandThresholds(type) {
  const thresholds = [];
  for(let score=0; score<=40; score++){
    const band=rawBand(score,type);
    if(!thresholds.length || thresholds.at(-1).band!==band) thresholds.push({band,score});
  }
  return thresholds;
}

export function mountBandEstimator(mount,out,reading) {
  const fields=reading?[select('type','Test type',[['academic','Academic'],['general','General Training']],'academic')]:[];
  fields.push(number('score','Correct answers out of 40',30,0,40,1),
    select('goal','Target practice band',Array.from({length:19},(_,i)=>(i/2).toFixed(1)),'7.5'));
  form(mount,fields,v=>{
    const type=reading?v.type:'listening', score=Number(v.score), thresholds=bandThresholds(type);
    const band=rawBand(score,type), target=thresholds.find(t=>t.band>=Number(v.goal));
    const details=[['Correct answers',score+' / 40'],['Practice accuracy',(score/40*100).toFixed(1)+'%'],
      ['Target band',v.goal],['Additional correct answers for target',Math.max(0,target.score-score)]];
    if(reading)details.unshift(['Test type',type==='academic'?'Academic':'General Training']);
    const next=thresholds.find(t=>t.band>band);
    if(next)details.push(['Next band',next.band.toFixed(1)+' at '+next.score+' correct']);
    const ranges=thresholds.map((item,i)=>[item.band.toFixed(1),item.score+'–'+((thresholds[i+1]?.score??41)-1)]);
    result(out,{label:reading?'Estimated reading band':'Estimated listening band',value:band.toFixed(1),details,
      html:'<details class="score-reference"><summary>See all raw-score ranges</summary>'+table(['Practice band','Correct out of 40'],ranges)+'</details>',
      copy:band.toFixed(1)+' ('+score+'/40)',note:'Practice estimate only. Raw-score boundaries vary between test versions.'});
  },{label:'Estimate my band',note:'Indicative conversion. See <a href="https://ielts.org/take-a-test/your-results/ielts-scoring-in-detail" target="_blank" rel="noopener">IELTS scoring guidance</a>.'});
}
