'use strict';
const $=id=>document.getElementById(id), yen=n=>'¥'+Math.round(Number(n)||0).toLocaleString('ja-JP');
const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
const currentMonth=()=>today().slice(0,7), defaultCats=['消耗品費','通信費','旅費交通費','地代家賃','水道光熱費','広告宣伝費','新聞図書費','会議費','接待交際費','支払手数料','外注工賃','雑費'];
const defaultSettings=()=>({theme:'simple',taxFiling:'',reminder:'30',lastBackup:null,categories:[...defaultCats]});
let db,entries=[],templates=[],settings=defaultSettings(),editing=null,categoryTouched=false,draftTimer,pendingTemplate=null,writingEntries=false;
const toast=msg=>{const el=$('toast');el.textContent=msg;el.classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.classList.remove('show'),3200)};
const openDb=()=>new Promise((resolve,reject)=>{const req=indexedDB.open('bside-keihi-navi',1);req.onupgradeneeded=()=>{const d=req.result;d.createObjectStore('entries',{keyPath:'id'});d.createObjectStore('templates',{keyPath:'id'});d.createObjectStore('meta',{keyPath:'key'})};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)});
const store=(name,mode='readonly')=>db.transaction(name,mode).objectStore(name);
const getAll=name=>new Promise((resolve,reject)=>{const q=store(name).getAll();q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)});
function writeTransaction(names, write) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error('保存が中断されました'));
    try {
      write(tx);
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}
const put = (name, value) => writeTransaction(name, tx => tx.objectStore(name).put(value));
const del = (name, id) => writeTransaction(name, tx => tx.objectStore(name).delete(id));
const meta=async(key,value)=>put('meta',{key,value});
const saveSettings=async()=>{await meta('settings',settings);applyTheme();renderBackupInfo()};
const escapeHtml=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function populateSelect(id,values,all=false){const el=$(id),before=el.value;el.replaceChildren();if(all)el.add(new Option('すべて',''));for(const v of values)el.add(new Option(v,v));if([...el.options].some(o=>o.value===before))el.value=before}
function renderCategoryOptions(){populateSelect('category',['未分類',...settings.categories]);populateSelect('filterCategory',['未分類',...settings.categories],true);$('categorySettings').innerHTML=settings.categories.map(c=>`<span class="tag">${escapeHtml(c)} <button data-remove="${escapeHtml(c)}" aria-label="${escapeHtml(c)}を削除">×</button></span>`).join('');$('categorySettings').querySelectorAll('[data-remove]').forEach(b=>b.addEventListener('click',async()=>{const c=b.dataset.remove;if(entries.some(e=>e.category===c)||templates.some(t=>t.category===c)){toast('使用中の科目は削除できません');return}if(!confirm(`「${c}」を削除しますか？`))return;settings.categories=settings.categories.filter(x=>x!==c);await saveSettings();renderCategoryOptions()}))}
function suggestion(s){const rules=[[/タオル|用紙|文房具|ペン|備品|消耗|洗剤|ティッシュ|インク/,'消耗品費'],[/スマホ|携帯|ネット|wifi|wi-fi|通信|電話|郵便|切手/,'通信費'],[/駐車|電車|バス|タクシー|高速|ガソリン|交通|出張/,'旅費交通費'],[/家賃|賃料|テナント/,'地代家賃'],[/電気|ガス|水道/,'水道光熱費'],[/広告|チラシ|宣伝|sns|販促/,'広告宣伝費'],[/書籍|本|雑誌|新聞/,'新聞図書費'],[/振込手数料|決済手数料|手数料/,'支払手数料'],[/外注|業務委託/,'外注工賃']];return rules.find(([re,c])=>re.test(s.toLowerCase())&&settings.categories.includes(c))?.[1]||null}
function autoCategory(){if(categoryTouched||editing)return;const c=suggestion($('description').value);$('category').value=c||'未分類';$('categoryHint').textContent=c?`「${c}」を候補として提案中（変更可能）`:'候補なし：未分類で保存できます'}
function businessValue(total,alloc,mode,percent,direct){if(!alloc)return total;if(mode==='direct')return Math.round(direct);return Math.round(total*percent/100)}
function updateBusiness(){const amount=Number($('amount').value)||0;const percent=Number($('percent').value)||0;const direct=Number($('directAmount').value)||0;$('businessAmount').textContent=yen(businessValue(amount,$('allocation').checked,$('allocationMode').value,percent,direct))}
function toggleFields(){$('cardWrap').hidden=$('payment').value!=='クレジットカード';$('allocationFields').hidden=!$('allocation').checked;$('percentWrap').hidden=$('allocationMode').value!=='percent';$('directWrap').hidden=$('allocationMode').value!=='direct';$('percent').disabled=!$('allocation').checked||$('allocationMode').value!=='percent';$('directAmount').disabled=!$('allocation').checked||$('allocationMode').value!=='direct';updateBusiness()}
function formData(){return{date:$('date').value,amount:Number($('amount').value),description:$('description').value.trim(),category:$('category').value,payment:$('payment').value,cardName:$('payment').value==='クレジットカード'?$('cardName').value.trim():'',allocation:$('allocation').checked,allocationMode:$('allocationMode').value,percent:Number($('percent').value),directAmount:Number($('directAmount').value),memo:$('memo').value.trim()}}
function newRecordId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, byte => byte.toString(16).padStart(2,'0')).join('');
}
function validDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const time = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date;
}
function validate(e){if(!validDate(e.date))return '正しい日付を入力してください';if(!Number.isSafeInteger(e.amount)||e.amount<=0)return '金額は1円以上の整数で入力してください';if(!e.description)return '内容を入力してください';if(e.allocation){if(!['percent','direct'].includes(e.allocationMode))return '計算方法を確認してください';if(e.allocationMode==='percent'&&(!Number.isFinite(e.percent)||e.percent<0||e.percent>100))return '割合は0〜100％で入力してください';if(e.allocationMode==='direct'&&(!Number.isSafeInteger(e.directAmount)||e.directAmount<0||e.directAmount>e.amount))return '経費額は0円以上、総額以下で入力してください'}return null}
function fillForm(e){$('date').value=e.date;$('amount').value=e.amount;$('description').value=e.description;$('category').value=e.category;$('payment').value=e.payment;$('cardName').value=e.cardName||'';$('allocation').checked=!!e.allocation;$('allocationMode').value=e.allocationMode||'percent';$('percent').value=e.percent??50;$('directAmount').value=e.directAmount??'';$('memo').value=e.memo||'';categoryTouched=true;toggleFields();updateBusiness()}
function resetForm(keep=false, clearDraft=true){clearTimeout(draftTimer);draftTimer=null;pendingTemplate=null;const prev=formData();$('expenseForm').reset();$('date').value=keep?prev.date:today();$('payment').value=keep?prev.payment:'現金';$('cardName').value=keep?prev.cardName:'';$('category').value='未分類';$('percent').value=50;editing=null;categoryTouched=false;$('entryTitle').textContent='経費を登録';$('cancelEdit').hidden=true;$('categoryHint').textContent='内容から候補を提案します';toggleFields();if(clearDraft)meta('draft',null).catch(()=>{})}
function flushDraft() {
  if (!draftTimer) return;
  clearTimeout(draftTimer);
  draftTimer = null;
  meta('draft', {
    ...formData(),
    amount: $('amount').value,
    percent: $('percent').value,
    directAmount: $('directAmount').value,
    categoryTouched,
    templateId: pendingTemplate
  }).catch(() => {});
}
function scheduleDraft() {
  clearTimeout(draftTimer);
  draftTimer = null;
  if (!editing && !writingEntries) draftTimer = setTimeout(flushDraft, 350);
}
async function saveEntry(next=false) {
  if (writingEntries) return;
  const form = $('expenseForm');
  if (!form.reportValidity()) return;
  const e = formData();
  const activeAmount = e.allocationMode === 'percent' ? $('percent') : $('directAmount');
  if (e.allocation && activeAmount.value === '') {
    toast('仕事割合または経費額を入力してください');
    return;
  }
  const err = validate(e);
  if (err) {
    toast(err);
    return;
  }
  const b = businessValue(e.amount,e.allocation,e.allocationMode,e.percent,e.directAmount);
  const editingId = editing;
  const old = entries.find(x => x.id === editingId);
  const templateId = old?.templateId || pendingTemplate || templates.find(t => t.sourceId === editingId)?.id;
  const template = templates.find(t => t.id === templateId);
  const now = new Date().toISOString();
  writingEntries = true;
  try {
    const id = editingId || newRecordId();
    await writeTransaction(['entries', 'meta'], tx => {
      const records = tx.objectStore('entries');
      records.getAll().onsuccess = event => {
        const current = event.target.result;
        if (editingId && !current.some(x => x.id === editingId)) {
          toast('別の画面で削除された経費です');
          tx.abort();
          return;
        }
        if (templateId && current.some(x => x.id !== editingId && matchesRecurringMonth(x, templateId, template?.sourceId, e.date.slice(0,7)))) {
          toast('同じ月の定期経費は登録済みです');
          tx.abort();
          return;
        }
        if (current.some(x => x.id !== editingId && x.date === e.date && x.amount === e.amount && x.description === e.description)
          && !confirm('同じ日付・金額・内容の経費があります。続けて保存しますか？')) {
          tx.abort();
          return;
        }
        records.put({...e,id,businessAmount:b,createdAt:old?.createdAt||now,updatedAt:now,...(templateId?{templateId}:{})});
        tx.objectStore('meta').put({key:'draft', value:null});
      };
    });
    entries = await getAll('entries');
    resetForm(next && !old, false);
    if (!next) $('listMonth').value = e.date.slice(0,7);
    renderAll();
    toast(old ? '変更を保存しました' : '経費を保存しました');
    if (!next) switchTab('list');
    else $('description').focus();
  } catch (error) {
    if (error.message !== '保存が中断されました') {
      toast('端末に保存できませんでした');
      console.error(error);
    }
  } finally {
    writingEntries = false;
  }
}
function switchTab(name){document.querySelectorAll('.tab').forEach(b=>b.classList.toggle('active',b.dataset.tab===name));document.querySelectorAll('.page').forEach(s=>s.classList.toggle('active',s.id===name));window.scrollTo({top:0,behavior:'instant'});if(name==='list')renderList();if(name==='report')renderReport()}
function renderList(){let arr=entries.filter(e=>e.date.startsWith($('listMonth').value));const q=$('search').value.trim().toLowerCase(),cat=$('filterCategory').value,pay=$('filterPayment').value;if(q)arr=arr.filter(e=>[e.description,e.memo,e.cardName,e.amount,e.category].some(v=>String(v??'').toLowerCase().includes(q)));if(cat)arr=arr.filter(e=>e.category===cat);if(pay)arr=arr.filter(e=>e.payment===pay);const sort=$('sort').value;arr.sort((a,b)=>sort==='old'?a.date.localeCompare(b.date):sort==='high'?b.businessAmount-a.businessAmount:sort==='low'?a.businessAmount-b.businessAmount:b.date.localeCompare(a.date));$('listCount').textContent=arr.length+'件';$('listTotal').textContent=yen(arr.reduce((s,e)=>s+e.businessAmount,0));$('expenseList').innerHTML=arr.length?arr.map(e=>`<div class="record"><div><strong>${escapeHtml(e.description)}</strong><small>${escapeHtml(e.date)} ・ ${escapeHtml(e.category)} ・ ${escapeHtml(e.payment)}${e.cardName?' / '+escapeHtml(e.cardName):''}</small>${e.allocation?`<small>支払額 ${yen(e.amount)} → 事業用 ${yen(e.businessAmount)}</small>`:''}${e.memo?`<small>${escapeHtml(e.memo)}</small>`:''}</div><div><div class="money">${yen(e.businessAmount)}</div><div class="actions"><button class="secondary" data-edit="${escapeHtml(e.id)}">編集</button><button class="ghost" data-delete="${escapeHtml(e.id)}">削除</button><button class="ghost" data-copy="${escapeHtml(e.id)}">コピー</button><button class="ghost" data-template="${escapeHtml(e.id)}">毎月</button></div></div></div>`).join(''):'<div class="empty">該当する経費はありません</div>';$('expenseList').querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>editEntry(b.dataset.edit));$('expenseList').querySelectorAll('[data-delete]').forEach(b=>b.onclick=()=>deleteEntry(b.dataset.delete));$('expenseList').querySelectorAll('[data-copy]').forEach(b=>b.onclick=()=>copyEntry(b.dataset.copy));$('expenseList').querySelectorAll('[data-template]').forEach(b=>b.onclick=()=>makeTemplate(b.dataset.template))}
function editEntry(id){const e=entries.find(x=>x.id===id);if(!e)return;flushDraft();pendingTemplate=null;editing=id;fillForm(e);$('entryTitle').textContent='経費を編集';$('cancelEdit').hidden=false;switchTab('entry')}
function copyEntry(id){const e=entries.find(x=>x.id===id);if(!e)return;clearTimeout(draftTimer);draftTimer=null;pendingTemplate=null;editing=null;fillForm({...e,date:today()});$('entryTitle').textContent='経費をコピーして登録';$('cancelEdit').hidden=false;categoryTouched=true;switchTab('entry')}
async function deleteEntry(id){if(!confirm('この経費を削除しますか？'))return;await del('entries',id);entries=await getAll('entries');renderAll();toast('削除しました')}
async function makeTemplate(id) {
  const entry = entries.find(record => record.id === id);
  if (!entry || writingEntries) return;
  if (templates.some(template => template.sourceId === id || template.id === entry.templateId)) {
    toast('毎月の候補に追加済みです');
    return;
  }
  if (!confirm(`「${entry.description}」を毎月の登録候補に追加しますか？`)) return;
  let added = false;
  writingEntries = true;
  try {
    await writeTransaction('templates', tx => {
      const records = tx.objectStore('templates');
      records.getAll().onsuccess = event => {
        if (event.target.result.some(template => template.sourceId === id || template.id === entry.templateId)) return;
        records.put({...entry, id: newRecordId(), sourceId: id});
        added = true;
      };
    });
    templates = await getAll('templates');
    renderRecurring();
    toast(added ? '毎月の候補に追加しました' : '毎月の候補に追加済みです');
  } catch (error) {
    toast('毎月の候補を保存できませんでした');
    console.error(error);
  } finally {
    writingEntries = false;
  }
}
function matchesRecurringMonth(entry, templateId, sourceId, month) {
  return (entry.templateId === templateId || entry.id === sourceId) && entry.date.slice(0,7) === month;
}
function renderRecurring(){const month=currentMonth();const pending=templates.filter(t=>!entries.some(e=>matchesRecurringMonth(e,t.id,t.sourceId,month)));$('recurringList').innerHTML=pending.length?pending.map(t=>`<div class="record"><div><strong>${escapeHtml(t.description)}</strong><small>${escapeHtml(t.category)} ・ 前回 ${yen(t.amount)}</small></div><div class="actions"><button class="secondary" data-use="${escapeHtml(t.id)}">内容を確認</button><button class="ghost" data-stop="${escapeHtml(t.id)}">候補を削除</button></div></div>`).join(''):'<div class="empty">今月の未登録候補はありません</div>';$('recurringList').querySelectorAll('[data-use]').forEach(b=>b.onclick=()=>{const t=templates.find(x=>x.id===b.dataset.use);if(!t)return;editing=null;fillForm({...t,date:today()});$('entryTitle').textContent='毎月の候補を確認';$('cancelEdit').hidden=false;pendingTemplate=t.id;scheduleDraft();switchTab('entry')});$('recurringList').querySelectorAll('[data-stop]').forEach(b=>b.onclick=async()=>{if(!confirm('毎月の登録候補から削除しますか？'))return;await del('templates',b.dataset.stop);templates=await getAll('templates');renderRecurring()})}
function entriesForPeriod(mode, year, month, start, end) {
  if (mode === 'year') return entries.filter(e => e.date.startsWith(year + '-'));
  if (mode === 'month') return entries.filter(e => e.date.startsWith(year + '-' + month + '-'));
  if (!start || !end || start > end) return null;
  return entries.filter(e => e.date >= start && e.date <= end);
}
function reportData() {
  return entriesForPeriod($('reportPeriod').value, $('reportYear').value, $('reportMonth').value, $('reportStart').value, $('reportEnd').value);
}
function renderReport(){const filtered=reportData();$('reportRangeError').hidden=!!filtered;const arr=filtered||[],sum=arr.reduce((s,e)=>s+e.businessAmount,0);$('reportTotal').textContent=yen(sum);$('reportCount').textContent=arr.length+'件';const grouped=new Map();for(const e of arr)grouped.set(e.category,(grouped.get(e.category)||0)+e.businessAmount);$('categoryBars').innerHTML=[...grouped.entries()].sort((a,b)=>b[1]-a[1]).map(([cat,val])=>`<div class="bar-row"><div class="bar-title"><span>${escapeHtml(cat)}</span><strong>${yen(val)}（${sum?Math.round(val/sum*100):0}%）</strong></div><div class="track"><div class="fill" style="width:${sum?val/sum*100:0}%"></div></div></div>`).join('')||'<p class="muted">まだ経費がありません</p>';const y=$('reportYear').value,monthly=Array.from({length:12},(_,i)=>entries.filter(e=>e.date.startsWith(`${y}-${String(i+1).padStart(2,'0')}`)).reduce((s,e)=>s+e.businessAmount,0));$('monthTrend').hidden=$('reportPeriod').value==='custom';const max=Math.max(1,...monthly);$('monthBars').innerHTML=monthly.map((v,i)=>`<div class="month-col" title="${i+1}月：${yen(v)}"><div class="pillar" style="height:${Math.max(2,v/max*130)}px"></div><small>${i+1}月</small></div>`).join('')}
function renderYears(){const years=new Set([new Date().getFullYear(),...entries.map(e=>Number(e.date.slice(0,4)))]);const opts=[...years].sort((a,b)=>b-a);for(const id of ['reportYear','exportYear']){const before=$(id).value;$(id).replaceChildren(...opts.map(y=>new Option(y+'年',String(y))));if(opts.includes(Number(before)))$(id).value=before}for(const id of ['reportMonth','exportMonth']){const before=$(id).value;$(id).replaceChildren(...Array.from({length:12},(_,i)=>new Option((i+1)+'月',String(i+1).padStart(2,'0'))));$(id).value=before||String(new Date().getMonth()+1).padStart(2,'0')}}
function applyTheme(){document.body.dataset.theme=settings.theme;$('theme').value=settings.theme;$('taxFiling').value=settings.taxFiling;const presets=['0','7','14','30'];$('reminder').value=presets.includes(settings.reminder)?settings.reminder:'custom';$('reminderDaysWrap').hidden=$('reminder').value!=='custom';$('reminderDays').value=presets.includes(settings.reminder)?'':settings.reminder}
function renderBackupInfo(){const last=settings.lastBackup;$('backupInfo').textContent=last?'前回のバックアップ：'+new Date(last).toLocaleString('ja-JP'):'バックアップはまだ作成されていません';const days=last?Math.floor((Date.now()-Date.parse(last))/86400000):Infinity;$('backupReminder').hidden=!(Number(settings.reminder)>0&&days>=Number(settings.reminder))}
function renderCards(){const cards=[...new Set(entries.map(e=>e.cardName).filter(Boolean))];$('cards').replaceChildren(...cards.map(x=>{const o=document.createElement('option');o.value=x;return o}))}
function renderAll(){renderYears();renderCards();renderList();renderReport();renderRecurring();renderBackupInfo()}
function download(text,name,mime){const url=URL.createObjectURL(new Blob([text],{type:mime}));const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000)}
async function backup(){const obj={app:'bside-keihi-navi',version:1,exportedAt:new Date().toISOString(),entries,templates,settings:{...settings,lastBackup:new Date().toISOString()}};download(JSON.stringify(obj,null,2),'keihi-navi-backup-'+today()+'.json','application/json');settings.lastBackup=obj.settings.lastBackup;await saveSettings();toast('バックアップファイルを保存しました。保存先を確認してください')}
function validEntry(e) {
  return e && typeof e.id === 'string' && e.id.length > 0 && validDate(e.date)
    && typeof e.description === 'string' && e.description.trim().length > 0
    && Number.isSafeInteger(e.amount) && e.amount > 0
    && Number.isSafeInteger(e.businessAmount) && e.businessAmount >= 0 && e.businessAmount <= e.amount
    && typeof e.category === 'string' && e.category.length > 0;
}
function uniqueRecords(records) {
  return records.every(validEntry) && new Set(records.map(e => e.id)).size === records.length;
}
async function restore(file) {
  if (writingEntries) {toast('保存操作が終わってから復元してください');return}
  if (file.size > 40*1024*1024) {toast('ファイルが大きすぎます（40MBまで）');return}
  let obj;
  try { obj=JSON.parse(await file.text()) }
  catch { toast('JSONファイルを読み取れません');return }
  if (obj?.app!=='bside-keihi-navi' || obj.version!==1 || !Array.isArray(obj.entries)
    || !Array.isArray(obj.templates) || !obj.settings || typeof obj.settings !== 'object'
    || Array.isArray(obj.settings) || obj.entries.length>100000 || obj.templates.length>10000
    || !uniqueRecords(obj.entries) || !uniqueRecords(obj.templates)) {
    toast('経費ナビの正しいバックアップではありません');
    return;
  }
  if (writingEntries || !confirm(`現在の経費 ${entries.length}件を、バックアップの ${obj.entries.length}件で置き換えます。よろしいですか？`)) return;
  const nextSettings = normalizeSettings(obj.settings, obj.entries, obj.templates);
  writingEntries = true;
  clearTimeout(draftTimer);
  draftTimer = null;
  try {
    await writeTransaction(['entries','templates','meta'], tx => {
      for (const name of ['entries','templates']) {
        const records = tx.objectStore(name);
        records.clear();
        for (const record of obj[name]) records.put(record);
      }
      tx.objectStore('meta').put({key:'settings', value:nextSettings});
      tx.objectStore('meta').put({key:'draft', value:null});
    });
    entries=obj.entries;
    templates=obj.templates;
    settings=nextSettings;
    renderCategoryOptions();
    resetForm(false, false);
    applyTheme();
    renderAll();
    toast('復元しました');
  } catch (error) {
    toast('復元できませんでした。保存済みのデータはそのままです');
    console.error(error);
  } finally {
    writingEntries = false;
  }
}
function normalizeSettings(saved, records, recurring) {
  const defaults = defaultSettings();
  const lastBackup = typeof saved.lastBackup === 'string' && Number.isFinite(Date.parse(saved.lastBackup)) ? saved.lastBackup : null;
  const categories = Array.isArray(saved.categories) ? saved.categories : defaults.categories;
  const used = [...records, ...recurring].map(e => e.category);
  return {
    theme: ['simple','bside','dark'].includes(saved.theme) ? saved.theme : defaults.theme,
    taxFiling: ['blue','white'].includes(saved.taxFiling) ? saved.taxFiling : defaults.taxFiling,
    reminder: /^\d+$/.test(saved.reminder) && Number(saved.reminder)<=3650 ? String(saved.reminder) : defaults.reminder,
    lastBackup,
    categories: [...new Set([...categories, ...used].filter(c => typeof c === 'string' && c && c !== '未分類'))]
  };
}
function selectedExportPeriod() {
  return {
    mode: $('exportRange').value,
    year: $('exportYear').value,
    month: $('exportMonth').value,
    start: $('exportStart').value,
    end: $('exportEnd').value
  };
}
function exportEntries({mode, year, month, start, end} = selectedExportPeriod()) {
  const records = entriesForPeriod(mode, year, month, start, end);
  if (!records) toast('開始日と終了日を確認してください');
  return records;
}
function businessPercent(entry) {
  if (!entry.amount) return 0;
  if (entry.allocation && entry.allocationMode === 'percent' && Number.isFinite(entry.percent)) {
    return entry.percent;
  }
  return Math.round(entry.businessAmount / entry.amount * 10000) / 100;
}
function csvEscape(x){let s=String(x??'');if(typeof x==='string'&&/^(?:\s*[=+@-]|[\t\r\n])/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'}
function csvExport(){const arr=exportEntries();if(!arr)return;const cols=['日付','内容','勘定科目','支払総額','事業使用割合(%)','事業経費額','支払い方法','カード名','メモ','作成日時','更新日時'];const rows=arr.sort((a,b)=>a.date.localeCompare(b.date)).map(e=>[e.date,e.description,e.category,e.amount,businessPercent(e),e.businessAmount,e.payment,e.cardName,e.memo,e.createdAt,e.updatedAt]);download('\ufeff'+[cols,...rows].map(r=>r.map(csvEscape).join(',')).join('\r\n'),'keihi-navi-'+today()+'.csv','text/csv;charset=utf-8');toast(arr.length+'件のCSVを書き出しました')}
function exportPeriodLabel({mode, year, month, start, end}) {
  const dateLabel = date => date.replaceAll('-', '/');
  if (mode === 'year') return `${year}/01/01 ～ ${year}/12/31（年間）`;
  if (mode === 'month') {
    const lastDay = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
    return `${year}/${month}/01 ～ ${year}/${month}/${lastDay}（月別）`;
  }
  return `${dateLabel(start)} ～ ${dateLabel(end)}（自由な期間）`;
}
function pdfPrint() {
  const period = selectedExportPeriod();
  const records = exportEntries(period);
  if (!records) return;

  const total = records.reduce((sum, entry) => sum + entry.businessAmount, 0);
  const categories = new Map();
  for (const entry of records) {
    categories.set(entry.category, (categories.get(entry.category) || 0) + entry.businessAmount);
  }
  const categoryRows = [...categories].map(([category, amount]) => `
    <tr><td>${escapeHtml(category)}</td><td class="number">${yen(amount)}</td></tr>`).join('');
  const detailRows = records.sort((a, b) => a.date.localeCompare(b.date)).map(entry => `
    <tr>
      <td>${escapeHtml(entry.date)}</td>
      <td>${escapeHtml(entry.description)}</td>
      <td>${escapeHtml(entry.category)}</td>
      <td class="number">${yen(entry.amount)}</td>
      <td class="number">${entry.allocation ? businessPercent(entry) + '％' : '—'}</td>
      <td class="number">${yen(entry.businessAmount)}</td>
    </tr>`).join('');

  let sheet = $('printSheet');
  if (!sheet) {
    sheet = document.createElement('div');
    sheet.id = 'printSheet';
    document.body.append(sheet);
  }
  sheet.innerHTML = `
    <h1>経費ナビ｜経費レポート</h1>
    <p>集計対象期間：${escapeHtml(exportPeriodLabel(period))}</p>
    <p>出力日：${today()} ／ 件数：${records.length}件</p>
    <p class="total">経費合計：${yen(total)}</p>
    <h2>勘定科目別</h2>
    <table class="print-summary">
      <thead><tr><th scope="col">科目</th><th scope="col" class="number">経費額</th></tr></thead>
      <tbody>${categoryRows || '<tr><td colspan="2">該当する経費はありません</td></tr>'}</tbody>
    </table>
    <h2>経費明細</h2>
    <table>
      <colgroup><col style="width:15%"><col style="width:29%"><col style="width:14%"><col style="width:14%"><col style="width:14%"><col style="width:14%"></colgroup>
      <thead><tr>
        <th scope="col">日付</th><th scope="col">内容</th><th scope="col">科目</th>
        <th scope="col" class="number">支払額</th><th scope="col" class="number">家事按分率</th><th scope="col" class="number">経費額</th>
      </tr></thead>
      <tbody>${detailRows || '<tr><td colspan="6">該当する経費はありません</td></tr>'}</tbody>
    </table>
    <p class="print-note">家事按分率は仕事で使う割合です。経費額を直接指定した場合は、支払額に対する経費額の割合を表示します。— は按分なしです。</p>
    <p class="print-note">※整理用の参考資料です。正式な帳簿・申告書ではありません。</p>`;
  window.print();
}
async function init(){try{db=await openDb();const m=await getAll('meta');const saved=m.find(x=>x.key==='settings')?.value;entries=await getAll('entries');templates=await getAll('templates');if(saved)settings=normalizeSettings(saved,entries,templates);$('date').value=today();$('listMonth').value=currentMonth();$('exportStart').value=today().slice(0,4)+'-01-01';$('exportEnd').value=today();$('reportStart').value=$('exportStart').value;$('reportEnd').value=today();renderCategoryOptions();$('category').value='未分類';applyTheme();renderAll();const draft=m.find(x=>x.key==='draft')?.value;if(draft&&confirm('前回の入力途中の内容を復元しますか？')){fillForm(draft);editing=null;categoryTouched=draft.categoryTouched??true;pendingTemplate=templates.some(t=>t.id===draft.templateId)?draft.templateId:null}else if(draft)await meta('draft',null);document.addEventListener('visibilitychange',()=>{if(document.hidden)flushDraft()});window.addEventListener('pagehide',flushDraft);document.querySelectorAll('.tab').forEach(b=>b.onclick=()=>switchTab(b.dataset.tab));$('expenseForm').onsubmit=e=>{e.preventDefault();saveEntry(false)};$('saveNext').onclick=()=>saveEntry(true);$('cancelEdit').onclick=()=>{resetForm();toast('入力画面に戻りました')};$('description').oninput=()=>{autoCategory();scheduleDraft()};$('category').onchange=()=>{categoryTouched=true;scheduleDraft()};for(const id of ['amount','date','payment','cardName','allocation','allocationMode','percent','directAmount','memo'])$(id).addEventListener('input',()=>{toggleFields();scheduleDraft()});for(const id of ['listMonth','search','filterCategory','filterPayment','sort'])$(id).addEventListener('input',renderList);for(const id of ['reportYear','reportMonth','reportPeriod','reportStart','reportEnd'])$(id).addEventListener('change',()=>{const mode=$('reportPeriod').value;$('reportMonthWrap').hidden=mode!=='month';$('reportYearWrap').hidden=mode==='custom';$('reportCustom').hidden=mode!=='custom';renderReport()});$('taxFiling').onchange=async()=>{const previous=settings.taxFiling;settings.taxFiling=$('taxFiling').value;try{await saveSettings()}catch(error){settings.taxFiling=previous;applyTheme();toast('申告区分を保存できませんでした');console.error(error)}};$('theme').onchange=async()=>{settings.theme=$('theme').value;await saveSettings()};$('reminder').onchange=async()=>{if($('reminder').value==='custom'){$('reminderDaysWrap').hidden=false;$('reminderDays').focus();return}settings.reminder=$('reminder').value;await saveSettings()};$('reminderDays').onchange=async()=>{const input=$('reminderDays');if(!input.reportValidity())return;settings.reminder=input.value;await saveSettings()};$('backupBtn').onclick=backup;$('restoreFile').onchange=async e=>{if(e.target.files?.[0])await restore(e.target.files[0]);e.target.value=''};$('addCategory').onclick=async()=>{const c=$('newCategory').value.trim();if(!c)return;if(settings.categories.includes(c)||c==='未分類'){toast('同じ勘定科目があります');return}settings.categories.push(c);$('newCategory').value='';await saveSettings();renderCategoryOptions();toast('科目を追加しました')};$('manageTemplates').onclick=()=>{switchTab('list');toast('経費の「毎月」から候補を登録できます')};$('exportRange').onchange=()=>{$('exportMonthWrap').hidden=$('exportRange').value!=='month';$('exportCustom').hidden=$('exportRange').value!=='custom';$('exportYearWrap').hidden=$('exportRange').value==='custom'};$('csvBtn').onclick=csvExport;$('pdfBtn').onclick=pdfPrint;if('serviceWorker'in navigator&&/^https?:$/.test(location.protocol)&&window.isSecureContext)navigator.serviceWorker.register('./sw.js').catch(()=>{});}catch(err){console.error(err);alert('端末内の保存機能を開始できませんでした。ブラウザのプライベートモードや保存設定を確認してください。')}}
// Monthly candidates are only recorded after user review and save.
init();
