const historyLimit = 90;
const gridPreviewLimit = 600;
const slowTickThreshold = 100;
const settings = document.querySelector('#founder-settings');
const rateInputs = [...settings.querySelectorAll('input')];
const populationLimit = document.querySelector('#population-limit');
const grid = document.querySelector('#population-grid');
const summary = document.querySelector('#population-summary');
const speciesSummary = document.querySelector('#species-summary');
const populationPreview = document.querySelector('#population-preview');
const historySummary = document.querySelector('#history-summary');
const status = document.querySelector('#simulation-status');
const canvas = document.querySelector('#frequency-chart');
const context = canvas.getContext('2d');
const runButton = document.querySelector('#run');
const pauseButton = document.querySelector('#pause');
const stepButton = document.querySelector('#step');
const resetButton = document.querySelector('#reset');
const tickSpeed = document.querySelector('#tick-speed');
const tickSpeedValue = document.querySelector('#tick-speed-value');

const founder = { isFounder: true, lineage: 0 };
const originalOffspring = { isFounder: false, lineage: 0 };
const cells = [];
let population;
let configuration;
let nextLineage;
let tick;
let history;
let timer = null;

function countSpecies(creatures) {
  const counts = new Map();
  for (const { lineage } of creatures) {
    counts.set(lineage, (counts.get(lineage) ?? 0) + 1);
  }
  return counts;
}

function advancePopulation(current, config, lineageId, random = Math.random) {
  const offspring = [];
  const speciesCounts = countSpecies(current);
  const canAdd = lineage => (speciesCounts.get(lineage) ?? 0) < config.speciesLimit;
  const addOffspring = creature => {
    offspring.push(creature);
    speciesCounts.set(creature.lineage, (speciesCounts.get(creature.lineage) ?? 0) + 1);
  };
  let spawns = 0;
  let mutations = 0;

  if (canAdd(0) && current.some(creature => creature.isFounder) && random() < config.spawn) {
    addOffspring(originalOffspring);
    spawns++;
  }

  for (const creature of current) {
    if (random() >= config.replication) continue;

    if (random() < config.mutation) {
      addOffspring({ isFounder: false, lineage: lineageId++ });
      mutations++;
    } else if (canAdd(creature.lineage)) {
      // All descendants inherit the original rates and keep their parent's color unless they mutate.
      addOffspring(creature.isFounder ? originalOffspring : creature);
    }
  }

  const survivors = current.filter(() => random() >= config.death);
  return {
    population: survivors.concat(offspring),
    lineageId,
    spawns,
    replicas: offspring.length - spawns,
    mutations,
    deaths: current.length - survivors.length
  };
}

function prepareRun() {
  if (configuration) return true;

  for (const input of rateInputs) {
    if (!input.reportValidity()) return false;
  }

  const values = Object.fromEntries(rateInputs.map(input => [input.id, input.valueAsNumber]));
  configuration = {
    spawn: values.spawn / 100,
    mutation: values.mutation / 100,
    replication: values.replication / 100,
    death: values.death / 100,
    speciesLimit: values['population-limit']
  };
  settings.disabled = true;
  return true;
}

function resetSimulation() {
  population = [founder];
  pauseSimulation();
  configuration = null;
  settings.disabled = false;
  nextLineage = 1;
  tick = 0;
  history = [{ total: 1, mutants: 0 }];
  renderPopulation();
}

function advanceTick() {
  const startedAt = performance.now();
  const result = advancePopulation(population, configuration, nextLineage);
  population = result.population;
  nextLineage = result.lineageId;
  tick++;

  const mutants = population.reduce((count, creature) => count + Number(creature.lineage > 0), 0);
  history.push({ total: population.length, mutants });
  if (history.length > historyLimit) history.shift();

  if (!population.length) {
    pauseSimulation();
    status.textContent = 'Population extinct. Reset to start again.';
  }
  renderPopulation(result);
  if (timer !== null && performance.now() - startedAt > slowTickThreshold) {
    pauseSimulation();
    const message = 'Paused after a slow tick to keep the page responsive. Resume or step to continue.';
    historySummary.textContent += ` · ${message}`;
    status.textContent = message;
  }
}

function renderPopulation(events) {
  const visibleCount = Math.min(gridPreviewLimit, population.length);
  while (cells.length < visibleCount) {
    const cell = document.createElement('span');
    cells.push(cell);
    grid.append(cell);
  }
  while (cells.length > visibleCount) cells.pop().remove();

  const speciesCounts = countSpecies(population);
  cells.forEach((cell, index) => {
    const creature = population[index];
    if (cell.dataset.lineage === String(creature.lineage) && cell.dataset.founder === String(creature.isFounder)) return;
    cell.dataset.lineage = creature.lineage;
    cell.dataset.founder = creature.isFounder;
    cell.title = creature.isFounder ? 'First creature · species 1' : `Species ${creature.lineage + 1}`;
    cell.className = creature.isFounder ? 'trait founder' : creature.lineage ? 'trait mutant' : 'trait original';
    if (creature.lineage) cell.style.setProperty('--lineage-color', `hsl(${(265 + creature.lineage * 137.508) % 360} 70% 67%)`);
    else cell.style.removeProperty('--lineage-color');
  });

  const limit = configuration?.speciesLimit ?? (populationLimit.validity.valid ? populationLimit.valueAsNumber : 100);
  const count = population.length;
  let largest = 0;
  for (const size of speciesCounts.values()) largest = Math.max(largest, size);
  summary.textContent = `Tick ${tick} · ${count.toLocaleString()} ${count === 1 ? 'creature' : 'creatures'} · ${speciesCounts.size.toLocaleString()} species`;
  speciesSummary.textContent = speciesCounts.size
    ? `Largest species: ${largest.toLocaleString()} / ${limit.toLocaleString()}`
    : `Limit per species: ${limit.toLocaleString()}`;
  populationPreview.hidden = count <= visibleCount;
  if (!populationPreview.hidden) populationPreview.textContent = `Showing the first ${visibleCount.toLocaleString()} creatures.`;
  const founderStatus = population.some(creature => creature.isFounder) ? 'First creature alive' : 'First creature gone';
  const mutantCount = history.at(-1).mutants;
  const populationStatus = count ? founderStatus : 'Population extinct. Reset to start again.';
  historySummary.textContent = `${populationStatus} · ${mutantCount} from mutated lineages`;
  if (events) historySummary.textContent += ` · Last tick: ${events.spawns} spawned, ${events.replicas} replicated (${events.mutations} mutations), ${events.deaths} died`;
  drawChart();
}

function drawChart() {
  if (!context) return;

  const left = 78;
  const right = canvas.width - 36;
  const top = 34;
  const bottom = canvas.height - 60;
  const chartMax = Math.max(2, ...history.map(point => point.total));
  const yAt = count => bottom - count / chartMax * (bottom - top);
  const xAt = i => left + (i / Math.max(1, history.length - 1)) * (right - left);

  context.clearRect(0, 0, canvas.width, canvas.height);
  context.font = '22px system-ui';
  context.fillStyle = '#b7c4c9';
  context.textAlign = 'right';
  context.textBaseline = 'middle';
  for (const count of [0, Math.floor(chartMax / 2), chartMax]) {
    const y = yAt(count);
    context.fillText(count.toLocaleString(), left - 9, y);
    context.strokeStyle = '#42525d';
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(left, y);
    context.lineTo(right, y);
    context.stroke();
  }
  context.textAlign = 'left';
  context.fillText(`Tick ${tick - history.length + 1}`, left, bottom + 29);
  if (history.length > 1) {
    context.textAlign = 'right';
    context.fillText(`Tick ${tick}`, right, bottom + 29);
  }

  drawTraitLine('#b8e6cf', [], point => point.total, xAt, yAt);
  drawTraitLine('#d4a5f4', [9, 7], point => point.mutants, xAt, yAt);
}

function drawTraitLine(color, dash, getShare, xAt, yAt) {
  context.strokeStyle = color;
  context.fillStyle = color;
  context.lineWidth = 4;
  context.setLineDash(dash);
  context.beginPath();
  context.moveTo(xAt(0), yAt(getShare(history[0])));
  for (let i = 1; i < history.length; i++) {
    context.lineTo(xAt(i), yAt(getShare(history[i])));
  }
  context.stroke();
  context.setLineDash([]);
  context.beginPath();
  context.arc(xAt(history.length - 1), yAt(getShare(history.at(-1))), 5, 0, Math.PI * 2);
  context.fill();
}

function pauseSimulation() {
  clearInterval(timer);
  timer = null;
  const extinct = population?.length === 0;
  runButton.disabled = extinct;
  pauseButton.disabled = true;
  stepButton.disabled = extinct;
}

function scheduleTicks() {
  clearInterval(timer);
  timer = setInterval(advanceTick, 1000 / tickSpeed.valueAsNumber);
}

tickSpeed.addEventListener('input', () => {
  tickSpeedValue.value = `${tickSpeed.value} ${tickSpeed.value === '1' ? 'tick' : 'ticks'}/sec`;
  if (timer !== null) scheduleTicks();
});

runButton.addEventListener('click', () => {
  if (timer !== null || !population.length || !prepareRun()) return;
  scheduleTicks();
  pauseButton.disabled = false;
  pauseButton.focus();
  runButton.disabled = true;
  stepButton.disabled = true;
  status.textContent = 'Simulation running.';
  advanceTick();
});

pauseButton.addEventListener('click', () => {
  pauseSimulation();
  runButton.focus();
  status.textContent = `Paused. ${summary.textContent}`;
});

stepButton.addEventListener('click', () => {
  if (!population.length || !prepareRun()) return;
  advanceTick();
  if (population.length) status.textContent = summary.textContent;
});

resetButton.addEventListener('click', () => {
  resetSimulation();
  status.textContent = `Reset. ${summary.textContent}`;
});

populationLimit.addEventListener('input', () => {
  if (!configuration) renderPopulation();
});

resetSimulation();
