// Schedule-conflict detection for target-factor selection.
//
// Before the user hits "최적화", we want chips for factors that can no
// longer fit the calendar (given the character's locked target races plus
// whatever factors are already selected) to show up disabled with a reason.
//
// This is modeled as a max-flow feasibility check: source -> requirement
// node (capacity = how many races still needed) -> candidate race nodes
// (shared across factors, so a race counted by two factors is only ever
// placed once) -> that race's open calendar-slot options -> sink. If max
// flow can't reach the total required amount, the combination can't be
// scheduled. Only the last-known-locked calendar (character's fixed target
// races) is treated as fixed; any non-locked entries are ignored here since
// "최적화" clears them before re-placing anyway.
//
// Known limitation: if a single race is the *only* remaining option for two
// different flexible (pool/or-group) requirements at once, this can report
// a conflict even though placing that one race would actually satisfy both.
// That case is rare in the current race data (checked by hand) and only
// makes this check slightly more conservative than reality, never less.

(function () {
  const DISTANCES = ["단거리", "마일", "중거리", "장거리"];

  function Graph() {
    this.adj = [];
  }
  Graph.prototype.addNode = function () {
    this.adj.push([]);
    return this.adj.length - 1;
  };
  Graph.prototype.addEdge = function (u, v, cap) {
    this.adj[u].push({ to: v, cap, rev: this.adj[v].length });
    this.adj[v].push({ to: u, cap: 0, rev: this.adj[u].length - 1 });
  };
  Graph.prototype.maxFlow = function (s, t) {
    let flow = 0;
    for (;;) {
      const prev = new Array(this.adj.length).fill(null);
      prev[s] = s;
      const queue = [s];
      for (let i = 0; i < queue.length && prev[t] === null; i++) {
        const u = queue[i];
        for (const e of this.adj[u]) {
          if (e.cap > 0 && prev[e.to] === null) {
            prev[e.to] = { u, e };
            queue.push(e.to);
          }
        }
      }
      if (prev[t] === null) break;
      let aug = Infinity;
      for (let v = t; v !== s; v = prev[v].u) aug = Math.min(aug, prev[v].e.cap);
      for (let v = t; v !== s; v = prev[v].u) {
        prev[v].e.cap -= aug;
        this.adj[v][prev[v].e.rev].cap += aug;
      }
      flow += aug;
    }
    return flow;
  };

  // Returns [{ need, candidates }] describing what a factor still needs,
  // after crediting anything already covered by the locked target races.
  function requirementNodesForFactor(factor, races, lockedPlannedNames) {
    const nodes = [];
    if (factor.requiredAll) {
      factor.requiredAll.forEach((name) => {
        if (!lockedPlannedNames.has(name)) nodes.push({ need: 1, candidates: [name] });
      });
      factor.orGroups.forEach((group) => {
        if (group.some((n) => lockedPlannedNames.has(n))) return; // already satisfied
        nodes.push({ need: 1, candidates: group.slice() });
      });
    } else if (factor.pool && factor.min) {
      const have = factor.pool.filter((n) => lockedPlannedNames.has(n)).length;
      const need = Math.max(0, factor.min - have);
      if (need > 0) nodes.push({ need, candidates: factor.pool.filter((n) => !lockedPlannedNames.has(n)) });
    } else if (factor.id === "all_distance") {
      DISTANCES.forEach((d) => {
        const pool = races.filter((r) => r.grade === "G1" && r.distance === d).map((r) => r.name);
        if (pool.some((n) => lockedPlannedNames.has(n))) return;
        nodes.push({ need: 1, candidates: pool.filter((n) => !lockedPlannedNames.has(n)) });
      });
    }
    // win_streak needs no specific race, just two adjacent slots; it has no
    // race-pool requirement so it's intentionally left out of this check.
    return nodes;
  }

  // Can every listed factor's remaining requirement be met by assigning
  // distinct races to distinct free calendar slots, on top of what's locked?
  function isFeasible(state, factorList) {
    const lockedPlannedNames = new Set(
      Object.values(state.calendar).filter((e) => e.locked).map((e) => e.raceName)
    );
    const lockedSlots = new Set(
      Object.entries(state.calendar).filter(([, e]) => e.locked).map(([key]) => key)
    );

    const allNodes = [];
    factorList.forEach((f) => {
      requirementNodesForFactor(f, state.races, lockedPlannedNames).forEach((n) => allNodes.push(n));
    });
    const requiredTotal = allNodes.reduce((sum, n) => sum + n.need, 0);
    if (requiredTotal === 0) return true;

    const g = new Graph();
    const source = g.addNode();
    const sink = g.addNode();
    const raceNodeId = new Map();
    const slotNodeId = new Map();

    function raceNode(name) {
      if (raceNodeId.has(name)) return raceNodeId.get(name);
      const id = g.addNode();
      raceNodeId.set(name, id);
      (state.raceSlotOptions.get(name) || []).forEach((key) => {
        if (lockedSlots.has(key)) return;
        if (!slotNodeId.has(key)) {
          const sid = g.addNode();
          slotNodeId.set(key, sid);
          g.addEdge(sid, sink, 1);
        }
        g.addEdge(id, slotNodeId.get(key), 1);
      });
      return id;
    }

    allNodes.forEach((n) => {
      const reqId = g.addNode();
      g.addEdge(source, reqId, n.need);
      n.candidates.forEach((name) => g.addEdge(reqId, raceNode(name), 1));
    });

    return g.maxFlow(source, sink) === requiredTotal;
  }

  // Returns Map<factorId, { reasons: string[] }> for factors that are not
  // currently selected but can no longer be scheduled alongside the
  // selection. Empty `reasons` means it's impossible on its own (its races
  // don't fit even without any other factor selected); otherwise `reasons`
  // names the selected factor(s) it collides with.
  function computeConflicts(state, factors, selectedFactorIds) {
    const allFactors = [...factors.nickname, ...factors.g1, ...factors.hidden];
    const planned = window.UmaState.plannedRaceNames(state);
    const filledBools = window.UmaState.filledSlotBooleans(state);
    const selectedList = allFactors.filter((f) => selectedFactorIds.has(f.id));

    const result = new Map();
    allFactors.forEach((f) => {
      if (selectedFactorIds.has(f.id)) return;
      if (f.id === "win_streak") return;
      if (f.evaluate(planned, filledBools).satisfied) return;
      if (isFeasible(state, [...selectedList, f])) return;

      if (!isFeasible(state, [f])) {
        result.set(f.id, { reasons: [] });
        return;
      }
      const culprits = selectedList.filter((sf) => !isFeasible(state, [f, sf]));
      result.set(f.id, { reasons: (culprits.length ? culprits : selectedList).map((c) => c.name) });
    });
    return result;
  }

  window.UmaConflicts = { computeConflicts };
})();
