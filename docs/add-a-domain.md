# Add a domain

Example with a domain named `backups`. A domain never imports another one: a test checks it.

A new type of agent, compute server, model or type of task needs less than this: they come from the data. A new type of
agent is one more collector and its line in `domains/agents/feeds.py`. A new compute server is one entry in
`domains/cluster/servers.py`, which says what it is and how to log in again.

## Backend

1. Create `backend/src/vps_dashboard/domains/backups/`:
   - `data.py`: the types of its data, and one `Source` per collector (name, maximum age);
   - `collector.py`: reads the real state and calls `core.collector.run_pass`. Standard library only;
   - `feeds.py`: `FEEDS`, each source with its rules for alerts.
2. Add its `FEEDS` to `registry.py`, in the order of the pages.
3. Add made-up data to `demo.py`.
4. Run `make types`.

## Service

Copy `deploy/units/vps-dashboard-collect-mistral.service`, with the account that can read the data. The tests in
`test_units.py` compare each service with its program: the folders, the age that the site accepts, the pauses. Every
unit of `deploy/units` is installed. A collector that needs an account of its own has it in `ACCOUNTS`, in
`deploy/lib.sh`.

## Page

1. Add the page to `PAGES` in `frontend/src/model/pages.ts`, and its component to `VIEWS` in `app/App.tsx`.
2. Add its reading to `Dashboard` in `api/dashboard.ts`, and its rules (title, silence) to `model/`.
3. Add its column to `pages/Home.tsx` and its building to `city/city.ts`: a light repeats a row of the page.

Then run `make check`.
