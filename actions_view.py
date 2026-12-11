"""Dashboard section: recommended actions the human planner approves or rejects."""
import json
from html import escape

CSS = """
.line { border-top: 1px solid #dfebdf; padding: 1rem 0; }
.line h3 { margin: 0 0 .25rem; font-size: 1.05rem; }
.line .meta { margin: 0 0 .75rem; color: #46514b; }
.options { display: grid; grid-template-columns: repeat(auto-fit, minmax(17rem, 1fr)); gap: .75rem; }
.opt { border: 1px solid #c9d8cd; border-radius: .5rem; padding: .75rem; background: #fbfdfb; display: flex; flex-direction: column; gap: .4rem; }
.opt.best { border: 2px solid #1b6554; padding: calc(.75rem - 1px); }
.opt.approved { background: #e2f3e8; border-color: #1b6554; }
.opt.rejected { opacity: .6; border-style: dashed; }
.opt h4 { margin: 0; font-size: 1rem; }
.tag { align-self: flex-start; font-size: .75rem; font-weight: 700; padding: .1rem .55rem; border-radius: 999px; background: #1b6554; color: white; }
.opt ul { margin: 0; padding-left: 1.1rem; }
.opt .facts { margin: 0; font-size: .92rem; }
.opt .note { margin: 0; font-size: .88rem; color: #46514b; }
.btns { display: flex; gap: .5rem; margin-top: auto; flex-wrap: wrap; }
.btns button, #copy-plan { font: inherit; padding: .4rem .9rem; border-radius: .4rem; border: 1px solid #1b6554; background: white; color: #175747; cursor: pointer; }
.btns button.approve { background: #1b6554; color: white; }
.btns button:disabled { opacity: .5; cursor: default; }
button:focus-visible { outline: 3px solid #f2b705; outline-offset: 2px; }
.status { font-weight: 700; }
.status.open { color: #9a3412; }
.status.done { color: #166534; }
#plan-summary { background: #f3f8f4; border: 1px solid #c9d8cd; border-radius: .5rem; padding: .75rem 1rem; margin-top: 1rem; }
#plan-summary ul { padding-left: 1.2rem; }
.assume { font-size: .9rem; color: #46514b; }
"""

SCRIPT = """
(function () {
  var data = JSON.parse(document.getElementById('rec-data').textContent);
  var decision = {};   // option id -> 'approved' | 'rejected'
  var root = document.getElementById('lines');
  var summary = document.getElementById('plan-summary');

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function money(n) { return 'INR ' + n.toLocaleString('en-IN'); }
  function approvedOf(line) { return line.options.find(function (o) { return decision[o.id] === 'approved'; }); }

  function decide(line, option, value) {
    if (decision[option.id] === value) { delete decision[option.id]; }
    else {
      if (value === 'approved') line.options.forEach(function (o) { if (decision[o.id] === 'approved') delete decision[o.id]; });
      decision[option.id] = value;
    }
    render();
  }

  function render() {
    root.replaceChildren();
    data.forEach(function (line) {
      var chosen = approvedOf(line);
      var box = el('div', 'line');
      box.append(el('h3', '', line.title));
      var status = el('span', 'status ' + (chosen ? 'done' : 'open'), chosen ? 'Approved: ' + chosen.label : 'Waiting for planner decision');
      var meta = el('p', 'meta', 'First short on day ' + line.first_short + ' · ' + line.missed + ' units at risk · ');
      meta.append(status);
      box.append(meta);
      var grid = el('div', 'options');
      line.options.forEach(function (option, index) {
        var state = decision[option.id] || '';
        var card = el('article', 'opt' + (index === 0 ? ' best' : '') + (state ? ' ' + state : ''));
        if (index === 0) card.append(el('span', 'tag', 'Suggested'));
        card.append(el('h4', '', option.label));
        var parts = el('ul');
        option.parts.forEach(function (p) { parts.append(el('li', '', p.summary)); });
        card.append(parts.children.length ? parts : el('p', 'facts', 'No units can be sourced on this route.'));
        card.append(el('p', 'facts', 'Cost ' + money(option.cost) + ' · shortage ' + option.missed_before + ' → ' + option.missed_after + (option.units ? ' · last arrival ' + option.arrival : '')));
        card.append(el('p', 'note', option.note));
        var buttons = el('div', 'btns');
        var approve = el('button', 'approve', state === 'approved' ? 'Approved ✓ (undo)' : 'Approve');
        approve.type = 'button';
        approve.disabled = !option.units || state === 'rejected';
        approve.addEventListener('click', function () { decide(line, option, 'approved'); });
        var reject = el('button', '', state === 'rejected' ? 'Rejected (undo)' : 'Reject');
        reject.type = 'button';
        reject.addEventListener('click', function () { decide(line, option, 'rejected'); });
        buttons.append(approve, reject);
        card.append(buttons);
        grid.append(card);
      });
      box.append(grid);
      root.append(box);
    });
    renderSummary();
  }

  function renderSummary() {
    summary.replaceChildren();
    var cost = 0, atRisk = 0, remaining = 0, undecided = 0, instructions = [];
    data.forEach(function (line) {
      atRisk += line.missed;
      var chosen = approvedOf(line);
      if (!chosen) { remaining += line.missed; undecided += 1; return; }
      remaining += chosen.missed_after;
      cost += chosen.cost;
      chosen.parts.forEach(function (p) { instructions.push(p.instruction); });
      if (chosen.missed_after > 0) instructions.push('CALL CUSTOMERS: ' + line.title + ' will still miss ' + chosen.missed_after + ' units.');
    });
    summary.append(el('h3', '', 'Approved plan'));
    summary.append(el('p', '', 'Units at risk: ' + atRisk + ' · Still short after approved actions: ' + remaining + ' · Spend: ' + money(cost) + ' · Lines waiting for a decision: ' + undecided));
    if (!instructions.length) { summary.append(el('p', '', 'Nothing approved yet. Approve or reject an option above.')); return; }
    var list = el('ul');
    instructions.forEach(function (text) { list.append(el('li', '', text)); });
    summary.append(list);
    var copy = el('button', '', 'Copy instructions');
    copy.id = 'copy-plan';
    copy.type = 'button';
    var note = el('span', 'assume', '');
    copy.addEventListener('click', function () {
      var text = instructions.join('\\n');
      if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { note.textContent = ' Copied.'; }, function () { note.textContent = ' Copy not available. Select the text instead.'; });
      else note.textContent = ' Copy not available. Select the text instead.';
    });
    summary.append(copy, note);
  }
  render();
})();
"""


def money(value):
    return f"INR {value:,}"


def day_text(day):
    return day.strftime("%d %b") if day else ""


def option_data(network, destination, product, option):
    code = product.code
    parts = []
    for part in option.parts:
        if part.route == "transfer":
            summary = f"Send {part.units} units from {part.source_name}, arrives {day_text(part.arrival_date)} (day {part.arrival_day})"
            instruction = (f"WAREHOUSE {part.source_name}: pick and send {part.units} units of {code} {product.name} to "
                           f"{destination}. Expected arrival {day_text(part.arrival_date)}.")
        else:
            summary = f"Order {part.units} units from {part.source_name}, arrives {day_text(part.arrival_date)} (day {part.arrival_day})"
            instruction = (f"PURCHASING: order {part.units} units of {code} {product.name} from {part.source_name} for "
                           f"{destination}. Expected arrival {day_text(part.arrival_date)}. Spend {money(part.cost)}.")
        parts.append({"summary": summary + f" · {money(part.cost)}", "instruction": instruction})
    return {
        "id": option.id, "label": option.label, "note": option.note, "units": option.units, "cost": option.cost,
        "missed_before": option.missed_before, "missed_after": option.missed_after,
        "arrival": f"{day_text(option.arrival_date)} (day {option.arrival_day})" if option.parts else "",
        "parts": parts,
    }


def actions_section(network, projection, scenario):
    recommendations = getattr(projection, "recommendations", [])
    if not recommendations:
        return "<h2>Recommended actions</h2><p>No stock line runs short, so no action is needed.</p>"
    lines = []
    for rec in recommendations:
        product = network.products[rec.product]
        destination = network.warehouses[rec.warehouse].name
        lines.append({
            "title": f"{destination} / {product.code} {product.name}",
            "first_short": rec.first_short, "missed": rec.missed,
            "options": [option_data(network, destination, product, option) for option in rec.options],
        })
    payload = json.dumps(lines).replace("<", "\\u003c")
    return (
        "<h2>Recommended actions</h2>"
        "<p>Each shortage has options built from the transfer and supplier quotes in <code>lane_quotes.csv</code>. "
        "The planner approves one option per line or rejects the ones that do not fit. Nothing is sent anywhere: "
        "approved options become the instructions listed at the bottom.</p>"
        "<p class='assume'>Assumptions: the decision is made on day 1; a route arrives on day 1 plus its transit days; "
        "a transfer only uses stock the sending warehouse does not need itself over the same window; alternate suppliers are "
        "not affected by the shutdown and can supply up to the quoted capacity. Quotes and stock are simulated data.</p>"
        "<div id='lines'></div><div id='plan-summary' aria-live='polite'></div>"
        f"<script type='application/json' id='rec-data'>{payload}</script>"
        f"<script>{SCRIPT}</script>"
    )
