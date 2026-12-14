# token-dashboard

Mod per Claude Code: una dashboard nel pannello laterale che mostra i token usati per modello, skill, MCP, plugin, agenti e tool.

Ha due schede:

- **Sessione**: i consumi della sessione corrente. Il report va in `report_sessione_<id>_<data>.md` sul Desktop.
- **Globale**: i consumi di tutte le sessioni. Il report va in `report_globale_<data>.md` sul Desktop.

Il tasto **Analizza** divide i consumi in ottimali, anomali e ottimizzabili, e scrive il report della scheda aperta.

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
