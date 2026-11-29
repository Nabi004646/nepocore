// Tool inputs use deliberate values, not saved browser form-history suggestions.
export function configureToolInputs(root){
 if(!root?.querySelectorAll)return;
 const elements=[...(root.matches?.('form,input,textarea,select')?[root]:[]),...root.querySelectorAll('form,input,textarea,select')];
 for(const el of elements){el.setAttribute('autocomplete','off');if(el.matches('input:not([type=checkbox]):not([type=radio]):not([type=file]),textarea')){el.setAttribute('autocapitalize','off');el.setAttribute('autocorrect','off');el.setAttribute('spellcheck','false');}}
}
export function markResultStale(out){
 if(!out?.querySelector('.panel-top')||out.hasAttribute('data-result-stale'))return;
 out.setAttribute('data-result-stale','true');
 const status=out.querySelector('.panel-top .status-pill');if(status)status.textContent='Update needed';
 const heading=out.querySelector('.panel-top h2');if(heading)heading.textContent='Let’s update your result.';
 const note=document.createElement('p');note.className='result-refresh-note';note.setAttribute('role','status');note.textContent='Your inputs changed. Run the tool again to see an updated result.';out.append(note);
}
export function installToolFormBehavior(main){
 configureToolInputs(main);
 const observer=new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes)if(node.nodeType===1)configureToolInputs(node);});
 observer.observe(main,{childList:true,subtree:true});
 const edited=ev=>{const input=ev.target.closest('#tool-input');if(!input||!ev.target.matches('input,textarea,select')||ev.target.matches('[type=file]')||ev.target.closest('.save-choice'))return;input.dataset.inputRevision=String((+input.dataset.inputRevision||0)+1);markResultStale(main.querySelector('#tool-result'));};
 main.addEventListener('input',edited,true);main.addEventListener('change',edited,true);
 return()=>{observer.disconnect();main.removeEventListener('input',edited,true);main.removeEventListener('change',edited,true);};
}

export function revealArea(target, {focus=true}={}) {
 if(!target?.isConnected || !target.getClientRects().length)return;
 const top=document.querySelector('.topbar')?.getBoundingClientRect().bottom || 0;
 const box=target.getBoundingClientRect();
 const vh=window.visualViewport?.height || window.innerHeight;
 if(box.top>=Math.max(0,top) && box.top<vh-Math.min(100,vh/4))return;
 if(focus){
   if(!target.hasAttribute('tabindex') && !target.matches('button,input,select,textarea,a[href]'))target.tabIndex=-1;
   target.focus({preventScroll:true});
 }
 const motion=matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.classList.contains('motion-paused');
 target.scrollIntoView({block:'start',behavior:motion?'instant':'smooth'});
}

export function focusToolInputs(panel, keyboard=false) {
 if(!panel)return;
 const touch=matchMedia('(pointer:coarse)').matches;
 const first=[...panel.querySelectorAll('input:not([type=hidden]):not(:disabled),textarea:not(:disabled),select:not(:disabled),button:not(:disabled)')].find(el=>el.getClientRects().length);
 const target=keyboard||!touch ? first||panel : panel;
 if(target===panel)panel.tabIndex=-1;
 target.focus({preventScroll:true});
 revealArea(panel,{focus:false});
}

export function installResultNavigation(main) {
 let intent=null;
 const cancel=()=>{intent=null;};
 for(const event of ['pointerdown','wheel','touchmove','keydown','input','change','reset']){
   document.addEventListener(event,cancel,{capture:true,passive:true});
 }
 function arm(target) {
   const input=target.closest('#tool-input'),output=main.querySelector('#tool-result');
   if(input&&output)intent={input,output};
 }
 main.addEventListener('click',ev=>{
   const edit=ev.target.closest('[data-edit-inputs]');
   if(edit){
     const input=main.querySelector('#tool-input');
     focusToolInputs(input,ev.detail===0);return;
   }
   const button=ev.target.closest('button');
   if(button&&button.type!=='reset'&&!button.disabled)arm(button);
 },true);
 main.addEventListener('keydown',ev=>{
   if(ev.key==='Enter'&&!ev.isComposing&&ev.target.matches('input:not([type=file]),select'))arm(ev.target);
 },true);
 const observer=new MutationObserver(records=>{
   if(!intent)return;
   const {input,output}=intent;
   if(!input.isConnected||!output.isConnected){cancel();return;}
   const error=input.querySelector('.form-error .error-box, .error-box[role=alert]');
   const changed=el=>el&&records.some(r=>r.target===el||el.contains(r.target)||[...r.addedNodes].some(n=>n===el||n.nodeType===1&&n.contains(el)));
   const heading=output.querySelector('.panel-top h2');
   const target=changed(error)?error:!output.hasAttribute('data-result-stale')&&changed(heading)?heading:null;
   if(!target)return;
   const captured=intent;
   requestAnimationFrame(()=>{
     if(intent!==captured||!target.isConnected)return;
     cancel();revealArea(target);
   });
 });
 observer.observe(main,{childList:true,subtree:true});
}
