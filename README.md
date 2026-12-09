# token-dashboard

Mod per Claude Code: una dashboard nel pannello laterale che mostra i token usati per modello, skill, MCP, plugin, agenti e tool. Il tasto **Analizza** divide i consumi in ottimali, anomali e ottimizzabili e scrive `report_<data>.md` sul Desktop.

Aprila con `/token-dashboard`.

## Installazione

Al prompt di una sessione Claude Code nel terminale:

```
/plugin install token-dashboard --marketplace flor3xx/token-dashboard
```

Rispondi `y` per aggiungere il marketplace, poi scegli lo scope (Invio = user).

Da shell:

```bash
claude plugin install token-dashboard --marketplace flor3xx/token-dashboard
```

Nell'app desktop: clicca **+** accanto al prompt, poi **Plugins**, **Add marketplace** con `flor3xx/token-dashboard`, poi **Add plugin**.
