# vps-dashboard

Private dashboard for the VPS, the cluster and the agents: a small city where every light is a figure of the page.
It also gives commands: budgets, jobs, tasks for Mistral, services, restart. See [docs/control.md](docs/control.md).

**Status:** a personal tool, published as an example. It is made for one server and one user, and it speaks to two
programs that are not public: `hpc-campaign` (a gateway to Slurm clusters, role of the `infra-vps` repository) and
`campaign` (a queue of tasks for Mistral). The demo needs neither, nor a server: its data are made up.

```bash
make install                  # needs uv, Node 22 and npm
make check                    # every control, in parallel
make demo SCENARIO=busy       # http://127.0.0.1:8000, also: normal, quiet, broken, empty
make types                    # after a change to the API, regenerate the frontend's types
```

To install it on a server, first replace the example values: `deploy/site.env` (Tailscale login and devices),
`EXPECTED_HOST` in `deploy/lib.sh`, and the accounts `me` and `research` in `deploy/units`.

- [What it does, and the rules of the page](docs/redesign.md)
- [Decisions](docs/decisions.md)
- [Terminals: how they work, who may open them](docs/terminal.md)
- [Add a domain](docs/add-a-domain.md)
- [Install, update, go back](deploy/README.md)

## License

[MIT](LICENSE), except two files that keep their own: the engine of Ghostty (MIT) and the font JetBrains Mono (OFL 1.1).
See [LICENSES.txt](frontend/src/terminal/LICENSES.txt).
