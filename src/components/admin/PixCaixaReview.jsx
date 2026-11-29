'use client';
import { useEffect, useState } from 'react';
import { getAdminAuthToken } from '@/lib/authClient';
export default function PixCaixaReview({orderId}) {
  const [rows,setRows]=useState([]);
  const [selected,setSelected]=useState(null);
  const [e2e,setE2e]=useState('');
  const [checked,setChecked]=useState(false);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const api=async(url, options={})=>fetch(url,{...options,headers:{...options.headers,Authorization:'Bearer '+await getAdminAuthToken()}});
  useEffect(()=>{let alive=true;api('/api/payments/caixa?orderId='+encodeURIComponent(orderId)).then(r=>r.json()).then(d=>{if(alive)setRows((d.attempts||[]).filter(x=>['review','claimed','approved'].includes(x.status))) }).catch(()=>{});return()=>{alive=false}},[orderId]);
  const download=async row=>{
    try {const r=await api('/api/payments/caixa?receipt='+row.id);if(!r.ok)throw new Error('Comprovante indisponível.');const blob=await r.blob();const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='comprovante.'+({'image/jpeg':'jpg','image/png':'png','image/webp':'webp','application/pdf':'pdf'}[row.receipt_mime]||'bin');a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}catch(e){setMessage(e.message)}
  };
  const confirm=async()=>{
    setBusy(true);setMessage('');
    try{const r=await api('/api/payments/caixa',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'admin_verify',attemptId:selected,e2e,confirmedInStatement:checked})});const d=await r.json();if(!r.ok||!d.approved)throw new Error(d.error||d.message||'Não foi possível confirmar.');window.location.reload()}catch(e){setMessage(e.message)}finally{setBusy(false)}
  };
  if(!rows.length)return null;
  return <section style={{background:'#fff',padding:16,margin:'12px 0',border:'1px solid #d6e3ee',borderRadius:12}}>
    <h3 style={{marginTop:0}}>Pix Caixa — conferência</h3>
    {rows.map(row=><div key={row.id} style={{padding:'10px 0',borderTop:'1px solid #e2e8f0'}}>
      <p style={{margin:'0 0 6px'}}>{row.sku} • R$ {Number(row.amount).toFixed(2)} • {row.status==='approved'?'Aprovado':'Pendente'}</p>
      <p style={{fontSize:'.8rem',overflowWrap:'anywhere'}}>E2E: {row.confirmed_e2e||row.submitted_e2e||'não extraído'} · Resultado: {row.bank_result||'pendente'}</p>
      {row.receipt_mime&&<button type="button" onClick={()=>download(row)}>Baixar comprovante</button>}
      {row.status!=='approved'&&<button type="button" style={{marginLeft:8}} onClick={()=>{setSelected(row.id);setE2e(row.confirmed_e2e||row.submitted_e2e||'');setChecked(false);setMessage('')}}>Conferir pagamento</button>}
      {selected===row.id&&<div style={{marginTop:12}}>
        <label style={{display:'block'}}>Identificador E2E<input value={e2e} onChange={e=>setE2e(e.target.value.trim())} style={{display:'block',width:'100%',boxSizing:'border-box'}}/></label>
        <label style={{display:'flex',gap:8,margin:'10px 0'}}><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> Conferi o extrato bancário e confirmei que esta transferência pertence a este pedido. Não aprove pelo comprovante sozinho.</label>
        <button type="button" disabled={!checked||busy||!/^E\d{20}[A-Za-z0-9]{11}$/.test(e2e)} onClick={confirm}>{busy?'Consultando Efí…':'Confirmar e liberar'}</button>
      </div>}
    </div>)}
    {message&&<p role="alert">{message}</p>}
  </section>
}
