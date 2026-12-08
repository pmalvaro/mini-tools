function node(tag, className, text) {
  const child = document.createElement(tag);
  child.className = className;
  if (text !== undefined) child.textContent = text;
  return child;
}

export function createArrivalPanel({ template, repository, stop, line, metadata, grouped, onSource }) {
  const section = template.content.firstElementChild.cloneNode(true);
  const header = section.querySelector('.section-heading');
  const heading = node(grouped ? 'h3' : 'h2', 'stop-name', stop.name);
  if (!grouped) {
    heading.id = 'arrival-stop-heading';
    heading.tabIndex = -1;
  }
  section.querySelector('.arrival-stop').append(heading, node('p', 'stop-meta', metadata));
  const status = section.querySelector('.status');
  const arrivals = section.querySelector('.arrivals');
  const notices = section.querySelector('.notices');
  const noticeList = notices.querySelector('ul');

  let result = null;
  let signature = null;

  function render() {
    if (!result) return;
    const rows = (result.value?.arrivals ?? [])
      .filter((arrival) => !line || arrival.line.toUpperCase() === line.toUpperCase())
      .map((arrival) => ({ arrival, assessment: repository.assessArrival(arrival) }))
      .filter(({ assessment }) => assessment.remainingMinutes !== null)
      .sort((a, b) => a.arrival.estimatedAt.localeCompare(b.arrival.estimatedAt))
      .map(({ arrival, assessment }) => [arrival.line, arrival.destination, assessment.remainingMinutes]);

    onSource(section, rows.length ? result.value.sourceUpdatedAt : null);

    const noticeSource = result.latestPartial ?? result.value;
    const visibleNotices = noticeSource && repository.assessSnapshot(noticeSource) !== 'expired'
      ? noticeSource.notices.map(({ text }) => text)
      : [];

    const expired = result.value && repository.assessSnapshot(result.value) === 'expired';
    let message = 'Sin llegadas estimadas en este momento.';
    if (result.error || !result.value) {
      message = rows.length
        ? 'No se pudo actualizar. Se muestra la última estimación disponible.'
        : 'No se pudieron consultar las llegadas. Puedes actualizar para volver a intentarlo.';
    } else if (expired) {
      message = 'La última estimación ha caducado. Actualiza para intentar obtener una nueva.';
    } else if (rows.length) {
      message = 'Llegadas estimadas';
    }

    const warning = Boolean(result.error || expired);
    const nextSignature = JSON.stringify([rows, visibleNotices, message, warning]);
    if (signature === nextSignature) return;
    signature = nextSignature;

    arrivals.replaceChildren(...rows.map(([lineCode, destination, minutes]) => {
      const row = node('li', 'arrival');
      const main = node('div', 'arrival-main');
      main.append(node('span', 'arrival-destination', destination));
      row.append(node('span', 'line-label', lineCode), main, node('span', 'eta', `${minutes} min`));
      return row;
    }));
    noticeList.replaceChildren(...visibleNotices.map((text) => node('li', '', text)));
    notices.hidden = visibleNotices.length === 0;
    status.classList.toggle('warning', warning);
    if (status.textContent !== message) status.textContent = message;
  }

  async function refresh(signal) {
    result = null;
    signature = null;
    status.classList.remove('warning');
    status.textContent = 'Consultando llegadas…';
    const response = await repository.refreshStopSnapshot(stop.transport, stop.id, { signal });
    if (signal.aborted) return;
    result = response;
    render();
  }

  return { section, header, heading, refresh, render };
}
