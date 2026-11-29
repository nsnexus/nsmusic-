'use client';
import { useEffect, useState } from 'react';
import { ChevronDown, Copy, Landmark, Upload, Loader2 } from 'lucide-react';
import { copiarTexto } from '@/lib/copiarTexto';
import { CAIXA_SKUS, CAIXA_MIMES } from '@/lib/pixCaixa';
import { formatBrl } from '@/lib/deliveryPackages';

const button = { width:'100%', minHeight:44, display:'flex', alignItems:'center', justifyContent:'center', gap:8, border:'1px solid #cbd5e1', borderRadius:10, background:'#fff', color:'#154c79', padding:'10px 12px', fontSize:'.9rem', fontWeight:700, cursor:'pointer' };
export default function PixCaixa({orderId, sku, onApproved}) {
  const [enabled,setEnabled] = useState(false);
  const [open,setOpen] = useState(false);
  const [attempt,setAttempt] = useState(null);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const [error,setError] = useState('');
  useEffect(() => {
    let alive = true;
    if (!orderId || !CAIXA_SKUS.includes(sku)) return;
    fetch('/api/payments/caixa?checkoutOrderId='+encodeURIComponent(orderId)+'&sku='+encodeURIComponent(sku), {cache:'no-store'}).then(r=>r.json()).then(d=>{
      if(alive) {
        setEnabled(d.enabled===true);
        if(d.existing) {setAttempt(d.existing);setMessage('Se já pagou, envie seu comprovante abaixo. Não faça outro pagamento.');}
      }
    }).catch(()=>{});
    return ()=>{alive=false};
  },[orderId,sku]);
  if (!orderId || !CAIXA_SKUS.includes(sku) || (!enabled && !attempt)) return null;
  const request = async body => {
    const res = await fetch('/api/payments/caixa',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({orderId,...body})});
    const d = await res.json().catch(()=>({}));
    if (!res.ok) throw new Error(d.error || d.message || 'Não foi possível concluir. Tente novamente.');
    return d;
  };
  const start = async () => {
    if (busy) return;
    setOpen(true); setBusy(true); setError(''); setMessage('');
    try {
      const a=await request({action:'start',sku});
      setAttempt(a);
      if(a.status==='review'||a.status==='claimed') setMessage('Seu comprovante está em conferência. Não faça outro pagamento.');
    } catch(e){setError(e.message)} finally{setBusy(false)}
  };
  const copy = async (value,label) => {
    try { if(!await copiarTexto(value)) throw new Error();setMessage(label+' copiado.');setError(''); }
    catch {setError('Não foi possível copiar. Selecione o texto manualmente.')}
  };
  const upload = async file => {
    if (!file || busy || !attempt) return;
    if (!CAIXA_MIMES.includes(file.type) || file.size>4*1024*1024) {setError('Envie uma imagem JPG, PNG, WebP ou PDF de até 4 MB.');return}
    setBusy(true);setError('');setMessage('');
    try {
      const base64=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=reject;r.readAsDataURL(file)});
      const d=await request({action:'verify',attemptId:attempt.attemptId,imageBase64:base64,mimeType:file.type});
      if(d.approved){setMessage('Pagamento confirmado!');onApproved?.();return}
      setAttempt(a=>({...a,status:'review'}));setMessage(d.message || 'Comprovante recebido. Aguarde a conferência.');
    } catch(e){setError(e.message)} finally{setBusy(false)}
  };
  return <section style={{marginTop:16,border:'1px solid #d6e3ee',borderRadius:12,padding:12,background:'#f8fbfe',color:'#163b55'}}>
    <button type="button" aria-expanded={open} onClick={()=>open?setOpen(false):attempt?setOpen(true):start()} disabled={busy} style={{...button,background:'transparent',border:0,justifyContent:'flex-start',padding:'4px 2px',textAlign:'left'}}>
      <Landmark size={20} aria-hidden="true"/><span style={{flex:1}}>Seu banco é Caixa ou Caixa Tem?</span><ChevronDown size={18} aria-hidden="true" style={{transform:open?'rotate(180deg)':undefined}}/>
    </button>
    {open&&<>
      <p style={{fontSize:'.86rem',lineHeight:1.5,margin:'8px 0 12px'}}>{enabled ? 'Se o Pix comum não funcionar, utilize esta alternativa. Se já pagou, não faça outro pagamento.' : 'A opção alternativa foi desativada. Se você já pagou por ela, envie o comprovante.'}</p>
      {attempt&&<>
        <p style={{margin:'0 0 10px',fontSize:'.95rem'}}>Valor do pedido: <strong>{formatBrl(attempt.amount)}</strong></p>
        {enabled&&attempt.status==='open'&&attempt.key&&<>
          <button type="button" style={{...button,background:'#005a95',color:'#fff',borderColor:'#005a95'}} onClick={()=>copy(attempt.qrCode,'Código Pix alternativo')}><Copy size={17}/>Copiar código Pix alternativo</button>
          <p style={{fontSize:'.82rem',margin:'10px 0 6px'}}>Se ainda não funcionar, pague pela chave CNPJ:</p>
          <input readOnly aria-label="Chave Pix CNPJ" value={attempt.key} onClick={e=>e.currentTarget.select()} style={{boxSizing:'border-box',width:'100%',padding:10,border:'1px solid #cbd5e1',borderRadius:8,fontSize:'1rem'}}/>
          <button type="button" onClick={()=>copy(attempt.key,'Chave CNPJ')} style={{...button,marginTop:8}}><Copy size={17}/>Copiar chave Pix</button>
        </>}
        <label style={{...button,marginTop:12,background:'#fff',cursor:busy?'wait':'pointer'}}>
          {busy?<Loader2 size={17}/>:<Upload size={17}/>}<span>{busy?'Conferindo…':'Enviar comprovante'}</span>
          <input type="file" aria-label="Enviar comprovante Pix Caixa" accept={CAIXA_MIMES.join(',')} disabled={busy} onChange={e=>{const f=e.target.files?.[0];e.target.value='';upload(f)}} style={{maxWidth:120,fontSize:'.7rem'}}/>
        </label>
        <p style={{fontSize:'.78rem',lineHeight:1.5,margin:'8px 0 0'}}>A música só será liberada após a confirmação do dinheiro recebido. Pagamentos por chave podem precisar de conferência manual.</p>
      </>}
      {busy&&!attempt&&<p role="status">Preparando alternativa…</p>}
      {!busy&&!attempt&&error&&<button type="button" style={button} onClick={start}>Tentar novamente</button>}
      {message&&<p role="status" style={{fontSize:'.85rem',lineHeight:1.4}}>{message}</p>}
      {error&&<p role="alert" style={{fontSize:'.85rem',color:'#991b1b'}}>{error}</p>}
    </>}
  </section>
}
