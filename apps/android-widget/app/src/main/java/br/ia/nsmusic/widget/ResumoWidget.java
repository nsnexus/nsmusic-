package br.ia.nsmusic.widget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.widget.RemoteViews;

import org.json.JSONObject;

/** Widget "NS Music · Hoje": faturamento, lucro líquido (com % sobre o faturamento), vendas e ritmo do dia. */
public class ResumoWidget extends AppWidgetProvider {
    static final String ACAO_ATUALIZAR = "br.ia.nsmusic.widget.ATUALIZAR";

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        // Redesenha NA HORA com o último resultado salvo, antes de ir à internet. Depois de instalar
        // uma versão nova, o launcher ainda guarda o desenho da versão anterior (com ids de tela que
        // mudaram) e mostra "Não é possível carregar o widget" até receber um desenho novo; sem isto,
        // o desenho novo só chegava depois da busca na API (até ~1 min, ou nunca se ela falhasse).
        mostrar(context, Resumo.ultimo(context), "Atualizando…");
        atualizarEmSegundoPlano(context);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, android.os.Bundle opcoes) {
        mostrar(context, Resumo.ultimo(context), null);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) {
            mostrar(context, Resumo.ultimo(context), "Atualizando…");
            atualizarEmSegundoPlano(context);
        } else if (ACAO_ATUALIZAR.equals(intent.getAction())) {
            mostrar(context, Resumo.ultimo(context), "Atualizando…");
            atualizarEmSegundoPlano(context);
        }
    }

    private void atualizarEmSegundoPlano(Context context) {
        final PendingResult pendente = goAsync();
        final Context app = context.getApplicationContext();
        new Thread(() -> {
            try {
                atualizarAgora(app);
            } finally {
                pendente.finish();
            }
        }).start();
    }

    /** Busca na API e redesenha todos os widgets. Chamar fora da thread principal. */
    static void atualizarAgora(Context context) {
        String chave = Resumo.chave(context);
        if (chave.isEmpty()) {
            mostrar(context, null, "Toque para configurar");
            return;
        }
        // Primeiro o saldo: é rápido e não depende do banco. Desenha já, sem esperar o resumo.
        Creditos.atualizar(context, chave);
        mostrar(context, Resumo.ultimo(context), "Atualizando…");
        // Em paralelo com o resumo: o Android dá pouco tempo para atualizar o widget.
        Thread funil = new Thread(() -> Resumo.atualizarFunil(context, chave));
        funil.start();
        Resumo.Busca b = Resumo.buscar(chave);
        if (b.json != null) Resumo.salvarUltimo(context, b.json);
        JSONObject atual = b.json != null ? b.json : Resumo.ultimo(context);
        mostrar(context, atual, b.erro);
        try {
            funil.join(30000);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        mostrar(context, atual, b.erro);
    }

    static void mostrar(Context context, JSONObject json, String aviso) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, ResumoWidget.class));
        if (ids.length == 0) return;

        RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_resumo);
        boolean semChave = Resumo.chave(context).isEmpty();

        long saldo = Creditos.ultimo(context);
        int faixa = Creditos.faixa(saldo);
        v.setTextViewText(R.id.creditos, saldo < 0 ? "" : "⚡ " + Creditos.formatar(saldo));
        v.setTextColor(R.id.creditos, Color.parseColor(faixa == 2 ? "#F87171" : faixa == 1 ? "#FACC15" : "#FFFFFF"));
        v.setContentDescription(R.id.creditos, "Créditos da Kie: " + Creditos.formatar(Math.max(0, saldo)));

        JSONObject funil = Resumo.funil(context);
        if (funil != null) {
            v.setTextViewText(R.id.musicas, "🎵 " + Creditos.formatar(funil.optLong("musicas")) + " músicas · "
                    + Creditos.formatar(funil.optLong("principais")) + " principais + " + Creditos.formatar(funil.optLong("bonus")) + " bônus");
            v.setTextViewText(R.id.conversao, "✅ " + Creditos.formatar(funil.optLong("pagas")) + " das principais pagas · "
                    + String.format(new java.util.Locale("pt", "BR"), "%.1f", funil.optDouble("conversao", 0)) + "%");
        } else {
            v.setTextViewText(R.id.musicas, "🎵 músicas de hoje: —");
            v.setTextViewText(R.id.conversao, "");
        }

        if (json != null) {
            // De madrugada, até a busca terminar, o último resultado salvo ainda é de ontem.
            String dia = json.optString("dia", "");
            boolean deHoje = dia.isEmpty() || dia.equals(Resumo.hoje());
            v.setTextViewText(R.id.titulo, deHoje ? "🎵 Hoje" : "🎵 Dia " + dia.substring(8) + "/" + dia.substring(5, 7));

            double lucro = json.optDouble("lucro", 0);
            JSONObject ritmo = json.optJSONObject("ritmo");
            int pct = ritmo != null ? ritmo.optInt("percentualVsMedia", 0) : 0;

            v.setTextViewText(R.id.faturamento, Resumo.reais(json.optDouble("faturamento", 0)));
            v.setTextViewText(R.id.lucro, Resumo.reais(lucro));
            v.setTextColor(R.id.lucro, Color.parseColor(lucro >= 0 ? "#4ADE80" : "#F87171"));
            // Margem sobre o faturamento do dia: lucro ÷ faturamento. Ex.: faturou R$ 1.000 e lucrou
            // R$ 390 → 39% (de cada real que entrou, 39 centavos ficaram). Sem faturamento, não há margem.
            double faturamento = json.optDouble("faturamento", 0);
            if (faturamento > 0.009) {
                long margem = Math.round(lucro / faturamento * 100);
                v.setTextViewText(R.id.margem, (margem >= 0 ? "▲ " : "▼ ") + margem + "% do fat.");
                v.setTextColor(R.id.margem, Color.parseColor(margem >= 0 ? "#4ADE80" : "#F87171"));
            } else {
                v.setTextViewText(R.id.margem, "");
                v.setTextColor(R.id.margem, Color.parseColor("#B3FFFFFF"));
            }
            // ROAS do dia, igual ao painel: faturamento ÷ anúncios (Meta com imposto + TikTok + Google).
            JSONObject despesas = json.optJSONObject("despesas");
            double anuncios = despesas != null ? despesas.optDouble("anuncios", 0) : 0;
            boolean anunciosOk = despesas != null && despesas.optBoolean("anunciosOk", false);
            if (anunciosOk && anuncios > 0.009) {
                double roas = faturamento / anuncios;
                v.setTextViewText(R.id.roas, "ROAS " + String.format(new java.util.Locale("pt", "BR"), "%.2f", roas) + "x");
                v.setTextColor(R.id.roas, Color.parseColor(roas < 1 ? "#F87171" : "#FFFFFF"));
            } else {
                v.setTextViewText(R.id.roas, anunciosOk ? "" : "ROAS —");
                v.setTextColor(R.id.roas, Color.parseColor("#B3FFFFFF"));
            }
            v.setTextViewText(R.id.vendas, String.valueOf(json.optInt("vendas", 0)));
            v.setTextViewText(R.id.ritmo, (pct >= 0 ? "▲ +" : "▼ ") + pct + "%");
            v.setTextColor(R.id.ritmo, Color.parseColor(pct >= 0 ? "#4ADE80" : "#F87171"));
            v.setTextViewText(R.id.projecao, ritmo != null
                    ? "proj. " + Resumo.reais(ritmo.optDouble("projecaoFaturamento", 0))
                    : "");
            String hora = Resumo.horaBr(json.optString("atualizadoEm", ""));
            v.setTextViewText(R.id.atualizado, aviso != null ? aviso : (hora.isEmpty() ? "" : "às " + hora));
        } else {
            v.setTextViewText(R.id.atualizado, aviso != null ? aviso : "");
        }

        // Toque no widget: abre o Dashboard (ou a configuração, se ainda não tem chave).
        Intent abrir = semChave
                ? new Intent(context, ConfigActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                : new Intent(Intent.ACTION_VIEW, Uri.parse(Resumo.URL_PAINEL));
        v.setOnClickPendingIntent(R.id.raiz, PendingIntent.getActivity(context, 1, abrir,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));

        // ⟳: atualiza na hora.
        Intent atualizar = new Intent(context, ResumoWidget.class).setAction(ACAO_ATUALIZAR);
        v.setOnClickPendingIntent(R.id.botao_atualizar, PendingIntent.getBroadcast(context, 2, atualizar,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));

        manager.updateAppWidget(ids, v);
    }
}
