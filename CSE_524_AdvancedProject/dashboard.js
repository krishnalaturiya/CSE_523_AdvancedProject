const API_BASE = (window.location.hostname==="localhost"||window.location.hostname==="127.0.0.1")
  ? `${window.location.protocol}//${window.location.host}`
  : "http://localhost:8000";

const charts = { 1:{compare:null,heatmap:null,segs:{},gestureSegs:{}}, 2:{compare:null,heatmap:null,segs:{},gestureSegs:{}}, 3:{compare:null,heatmap:null,segs:{},gestureSegs:{}}, 4:{compare:null,heatmap:null,segs:{},gestureSegs:{}} };
let gestureCharts = {};
let activeGestureVideo = 1;
const analyzedVideos = new Set();
const gestureByVideo = {};
const gestureRequestIds = {};
const segmentPunchlines = { 1:[], 2:[], 3:[], 4:[] };
const punchlineCharts = { 1:null, 2:null, 3:null, 4:null };
const PART_COLORS = ["#f5e642","#38bdf8","#4fffb0","#c084fc","#ff8a4c","#f472b6","#94a3b8"];
const VIDEO_URLS = {
  1:"https://www.youtube.com/watch?v=WSx2gqeEyLE",
  2:"https://www.youtube.com/watch?v=faNCfJL9008",
  3:"https://www.youtube.com/watch?v=q1GGUSgRvlk"
};

function videoUrl(vid) {
  if (VIDEO_URLS[vid]) return VIDEO_URLS[vid];
  return document.getElementById(`url-input-${vid}`)?.value.trim() || "";
}

const DEFAULTS = {
  1:[
    {label:"Part 1",start_s:0,  end_s:51},
    {label:"Part 2",start_s:52, end_s:108},
    {label:"Part 3",start_s:109,end_s:151},
    {label:"Part 4",start_s:152,end_s:202},
    {label:"Part 5",start_s:203,end_s:262},
  ],
  2:[
    {label:"Part 1",start_s:82, end_s:133},
    {label:"Part 2",start_s:134,end_s:174},
    {label:"Part 3",start_s:175,end_s:215},
    {label:"Part 4",start_s:216,end_s:272},
    {label:"Part 5",start_s:273,end_s:320},
  ],
  3:[
    {label:"Cleveland 1",start_s:31,end_s:206},
    {label:"Lorain OH",start_s:206,end_s:547},
    {label:"Nashville",start_s:547,end_s:950},
    {label:"Pittsburgh",start_s:950,end_s:1141},
    {label:"Cleveland 2",start_s:1141,end_s:1383},
  ],
  4:[]
};

// ── Segment row builder ──────────────────────────────────────────────────────

function buildDefaultRows(vid) {
  document.getElementById(`seg-rows-${vid}`).innerHTML="";
  DEFAULTS[vid].forEach(s=>appendSegRow(vid,s.label,s.start_s,s.end_s));
}

function appendSegRow(vid,label="",start="",end="") {
  const row=document.createElement("div"); row.className="seg-row";
  row.innerHTML=`
    <input class="lbl-input" type="text" placeholder="Part N" value="${label}" />
    <input type="number" placeholder="0"  min="0" value="${start}" />
    <input type="number" placeholder="60" min="0" value="${end}" />
    <button class="seg-del" onclick="this.closest('.seg-row').remove()" title="Remove">×</button>`;
  document.getElementById(`seg-rows-${vid}`).appendChild(row);
}

function addSegRow(vid) { appendSegRow(vid); }

function getSegments(vid) {
  const segs=[];
  document.querySelectorAll(`#seg-rows-${vid} .seg-row`).forEach(row=>{
    const inp=row.querySelectorAll("input");
    const label=inp[0].value.trim()||`Part ${segs.length+1}`;
    const s=parseFloat(inp[1].value), e=parseFloat(inp[2].value);
    if(!isNaN(s)&&!isNaN(e)&&e>s) segs.push({label,start_s:s,end_s:e});
  });
  return segs;
}

// ── Tab switching ────────────────────────────────────────────────────────────

function switchTab(n) {
  activeGestureVideo = n;
  document.getElementById("gesture-panel").style.display = analyzedVideos.has(n) ? "block" : "none";
  renderGestureChart(gestureByVideo[n] || null);
  document.querySelectorAll(".tab-panel").forEach(p=>p.classList.remove("active"));
  document.querySelectorAll(".tab-btn").forEach(b=>b.classList.remove("active"));
  document.getElementById(`panel-${n}`).classList.add("active");
  document.getElementById(`tab-btn-${n}`).classList.add("active");
  window.updateCombinedViewButton?.();
}

window.addEventListener("DOMContentLoaded",()=>{
  [1,2,3,4].forEach(vid=>buildDefaultRows(vid));
  if(!DEFAULTS[4].length) appendSegRow(4,"Part 1",0,60);
  renderGestureChart(null);
  document.addEventListener("keydown",event=>{ if(event.key==="Escape") closeInfoModal(); });
});

// ── Analysis fetch ───────────────────────────────────────────────────────────

async function runAnalysis(vid) {
  const customUrl=videoUrl(vid);
  const segs=getSegments(vid);
  const errEl=document.getElementById(`error-box-${vid}`);
  errEl.classList.remove("visible");

  if(!customUrl){errEl.textContent="Add a YouTube URL before starting the analysis.";errEl.classList.add("visible");return;}
  if(!segs.length){errEl.textContent="Add at least one valid segment (end > start).";errEl.classList.add("visible");return;}

  const forcingMovement=document.getElementById(`force-gesture-${vid}`)?.checked;
  setStatus(vid,forcingMovement?"Reprocessing movement analysis…":"Preparing your analysis…",forcingMovement?"Checking for saved audio results while MediaPipe processes movement again.":"Checking for matching saved audio and movement results. Missing results will be processed automatically.");
  document.getElementById(`analyze-btn-${vid}`).disabled=true;

  try {
    const url=customUrl;
    const form=new FormData(); form.append("url",url); form.append("segments",JSON.stringify(segs));
    form.append("force_gesture", document.getElementById(`force-gesture-${vid}`)?.checked ? "true" : "false");
    const resp=await fetch(`${API_BASE}/api/analyze/full`,{method:"POST",body:form});
    if(!resp.ok) throw new Error(`Server error ${resp.status}: ${await resp.text()}`);
    const data=await resp.json();
    hideStatus(vid);
    renderAll(vid,data);
  } catch(e) {
    hideStatus(vid); showError(vid,e.message);
  } finally {
    document.getElementById(`analyze-btn-${vid}`).disabled=false;
  }
}

// ── Render all results ───────────────────────────────────────────────────────

function averageMetric(items,reader){const values=items.map(reader).filter(Number.isFinite);return values.length?values.reduce((sum,value)=>sum+value,0)/values.length:null;}
function averageLaughDuration(segment){const values=(segment.laugh_events||[]).map(event=>Number(event.laugh_duration_s)).filter(Number.isFinite);return values.length?values.reduce((sum,value)=>sum+value,0)/values.length:0;}
function winnerExplanation(segs,winIdx){
  const winner=segs[winIdx];if(!winner)return"The analysis did not return enough information to explain this result.";
  const others=segs.filter((_,index)=>index!==winIdx);if(!others.length)return"This was the only analyzed performance, so there is no comparison group.";
  const advantages=[];
  const compareHigher=(value,baseline,minimum,formatter)=>{if(!Number.isFinite(value)||!Number.isFinite(baseline)||baseline<=0||value-baseline<minimum)return;advantages.push({strength:(value-baseline)/baseline,text:formatter(value,baseline)});};
  compareHigher(Number(winner.laughs_per_minute),averageMetric(others,item=>Number(item.laughs_per_minute)),.25,(value,baseline)=>`${Math.round((value/baseline-1)*100)}% more laughs per minute`);
  const coverage=Number(winner.laugh_coverage_pct),otherCoverage=averageMetric(others,item=>Number(item.laugh_coverage_pct));if(Number.isFinite(coverage)&&Number.isFinite(otherCoverage)&&coverage-otherCoverage>=.5)advantages.push({strength:(coverage-otherCoverage)/Math.max(5,otherCoverage),text:`${(coverage-otherCoverage).toFixed(1)} percentage points more laughter coverage`});
  compareHigher(Number(winner.avg_laugh_intensity),averageMetric(others,item=>Number(item.avg_laugh_intensity)),.015,(value,baseline)=>`${Math.round((value/baseline-1)*100)}% stronger average laugh intensity`);
  compareHigher(averageLaughDuration(winner),averageMetric(others,averageLaughDuration),.1,(value,baseline)=>`laughs lasting ${(value-baseline).toFixed(1)} seconds longer on average`);
  const latency=Number(winner.avg_laugh_latency_s),otherLatency=averageMetric(others,item=>Number(item.avg_laugh_latency_s));if(Number.isFinite(latency)&&Number.isFinite(otherLatency)&&otherLatency-latency>=.1)advantages.push({strength:(otherLatency-latency)/Math.max(.5,otherLatency),text:`an audience response ${(otherLatency-latency).toFixed(1)} seconds faster`});
  advantages.sort((a,b)=>b.strength-a.strength);
  if(!advantages.length)return `${winner.label} had the highest combined comedy score, although its individual reaction metrics were close to the other performances.`;
  const selected=advantages.slice(0,3).map(item=>item.text),detail=selected.length===1?selected[0]:selected.length===2?`${selected[0]} and ${selected[1]}`:`${selected[0]}, ${selected[1]}, and ${selected[2]}`;
  return `Compared with the other performances, ${winner.label} produced ${detail}.`;
}
function renderWinnerExplanation(vid,segs,winIdx){
  const banner=document.getElementById(`winner-banner-${vid}`);let panel=document.getElementById(`winner-explanation-${vid}`);
  if(!panel){panel=document.createElement("section");panel.id=`winner-explanation-${vid}`;panel.className="winner-explanation";banner.insertAdjacentElement("afterend",panel);}
  panel.innerHTML=`<div class="winner-explanation-icon">Why</div><div><h3>Why this delivery performed best</h3><p></p><span>Comparison uses the average of the other analyzed performances.</span></div>`;
  panel.querySelector("p").textContent=winnerExplanation(segs,winIdx);
}
function renderResultSource(vid,data){
  const results=document.getElementById(`results-${vid}`),banner=document.getElementById(`winner-banner-${vid}`);
  let notice=document.getElementById(`result-source-${vid}`);if(!notice){notice=document.createElement("div");notice.id=`result-source-${vid}`;notice.className="result-source-status";results.insertBefore(notice,banner);}
  const audioSaved=data.audio_cache_hit===true,movementSaved=data.gesture_cache_hit===true,movementFailed=Boolean(data.gesture_error);
  if(movementFailed){notice.className="result-source-status warning";notice.textContent=`Audio analysis is ready. Movement analysis could not be loaded: ${data.gesture_error}`;}
  else if(audioSaved&&movementSaved){notice.className="result-source-status saved";notice.textContent="Loaded saved audio and movement results. No reprocessing was needed.";}
  else if(audioSaved){notice.className="result-source-status";notice.textContent="Loaded saved audio results; movement analysis was processed now.";}
  else if(movementSaved){notice.className="result-source-status";notice.textContent="Audio analysis was processed now; saved movement results were loaded.";}
  else{notice.className="result-source-status";notice.textContent="New audio and movement analysis completed.";}
  const badge=document.querySelector(`#panel-${vid} .saved-badge`);if(badge)badge.textContent=audioSaved&&movementSaved?"Saved results loaded":"Analysis complete";
}
function renderAll(vid,data) {
  const segs=data.segments||[], winIdx=data.overall_winner_index??0;
  analyzedVideos.add(vid);
  if(vid===activeGestureVideo) document.getElementById("gesture-panel").style.display="block";
  document.getElementById(`results-${vid}`).style.display="block";
  renderResultSource(vid,data);
  const w=segs[winIdx]||{};
  document.getElementById(`winner-banner-${vid}`).classList.add("show");
  document.getElementById(`winner-label-${vid}`).textContent=(w.label||"—")+" had the strongest reaction";
  document.getElementById(`winner-lpm-${vid}`).textContent=fmt(w.laughs_per_minute,1);
  document.getElementById(`winner-coverage-${vid}`).textContent=fmt(w.laugh_coverage_pct,1)+"%";
  document.getElementById(`winner-score-${vid}`).textContent=w.comedy_score??"—";
  renderWinnerExplanation(vid,segs,winIdx);
  renderHeatmapChart(vid,segs,winIdx);
  if(!window._lastSegData) window._lastSegData={};
  window._lastSegData[vid]={segs,winIdx};
  gestureRequestIds[vid] = (gestureRequestIds[vid] || 0) + 1;
  gestureByVideo[vid] = normalizeGestureData(data.gesture);
  if (vid === activeGestureVideo) renderGestureChart(gestureByVideo[vid], data.gesture_error);
  renderSegmentCards(vid,segs,winIdx,gestureByVideo[vid]);
  if(data.punchline_analysis?.length>0){
    const el=document.getElementById(`punchline-status-${vid}`); if(el) el.style.display="none";
    segmentPunchlines[vid]=data.punchline_analysis;
    renderPunchlineChart(vid,data.punchline_analysis);
    renderPunchlineTable(vid,data.punchline_analysis);
    segs.forEach((seg,i)=>{renderSegHeatmap(vid,i,seg,PART_COLORS[i%PART_COLORS.length]);renderEventsTable(vid,i,seg.laugh_events,data.punchline_analysis,seg.start_s);});
  } else { loadPunchlineData(vid); }
  window.updateCombinedViewButton?.();
}

// ── Charts ───────────────────────────────────────────────────────────────────

const audienceTimelineSegments={id:"audienceTimelineSegments",beforeDatasetsDraw(chart,args,options){
  const ranges=options.ranges||[];if(!ranges.length)return;
  const {ctx,chartArea:area,scales:{x}}=chart;ctx.save();ctx.beginPath();ctx.rect(area.left,area.top,area.right-area.left,area.bottom-area.top);ctx.clip();
  ranges.forEach((range,index)=>{const left=Math.max(area.left,x.getPixelForValue(range.start)),right=Math.min(area.right,x.getPixelForValue(range.end));if(right<=left)return;ctx.fillStyle=index%2===0?"#f5e64208":"#4fffb008";ctx.fillRect(left,area.top,right-left,area.bottom-area.top);});
  ctx.strokeStyle="#d8d3b5";ctx.lineWidth=1.5;ctx.setLineDash([6,5]);
  [...new Set(ranges.flatMap(range=>[range.start,range.end]))].forEach(second=>{const pixel=x.getPixelForValue(second);if(pixel<area.left||pixel>area.right)return;ctx.beginPath();ctx.moveTo(pixel,area.top);ctx.lineTo(pixel,area.bottom);ctx.stroke();});
  ctx.setLineDash([]);ctx.fillStyle="#d3d0bd";ctx.font="600 11px sans-serif";
  ranges.forEach((range,index)=>{const left=Math.max(area.left,x.getPixelForValue(range.start)),right=Math.min(area.right,x.getPixelForValue(range.end));if(right-left>55)ctx.fillText(range.label,left+6,area.top+14+(index%2)*14,right-left-12);});ctx.restore();
}};
Chart.register(audienceTimelineSegments);

function formatVideoTimestamp(seconds){
  const value=Math.max(0,Math.round(Number(seconds)||0)),hours=Math.floor(value/3600),minutes=Math.floor((value%3600)/60),secs=value%60;
  return hours?`${hours}:${String(minutes).padStart(2,"0")}:${String(secs).padStart(2,"0")}`:`${minutes}:${String(secs).padStart(2,"0")}`;
}
function buildAudienceTimeline(segs){
  const points=[],ranges=[];let previousEnd=null,maxResponse=0;
  segs.forEach((segment,index)=>{
    const start=Number(segment.start_s),end=Number(segment.end_s),duration=end-start;if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return;
    if(previousEnd!==null&&start>previousEnd+.001)points.push({x:(previousEnd+start)/2,y:null});
    const label=segment.label||`Part ${index+1}`,texts=Array.isArray(segment.heatmap_texts)?segment.heatmap_texts:[];
    const events=(Array.isArray(segment.laugh_events)?segment.laugh_events:[]).map(event=>{let eventStart=Number(event.laugh_start_s),eventEnd=Number(event.laugh_end_s);if(start>0&&eventStart<start&&eventStart<=duration+1){eventStart+=start;eventEnd+=start;}return{start:eventStart,end:eventEnd,intensity:Math.max(0,Math.min(1,Number(event.laugh_intensity_mean)||0))};}).filter(event=>Number.isFinite(event.start)&&Number.isFinite(event.end)&&event.end>event.start);
    const raw=[];for(let second=Math.floor(start);second<Math.ceil(end);second++){const binStart=Math.max(start,second),binEnd=Math.min(end,second+1),binDuration=Math.max(.001,binEnd-binStart);const response=events.reduce((sum,event)=>sum+Math.max(0,Math.min(binEnd,event.end)-Math.max(binStart,event.start))*event.intensity,0)/binDuration;raw.push({second:binStart+binDuration/2,response:Math.min(1,response)});}
    raw.forEach(sample=>{const windowStart=sample.second-2.5,windowEnd=sample.second+2.5;let weightedTotal=0,weight=0;raw.forEach(neighbor=>{const overlap=Math.max(0,Math.min(windowEnd,neighbor.second+.5)-Math.max(windowStart,neighbor.second-.5));weightedTotal+=neighbor.response*overlap;weight+=overlap;});const rolling=weight?weightedTotal/weight:0,y=rolling*100,progress=(sample.second-start)/duration,transcriptIndex=texts.length?Math.min(texts.length-1,Math.max(0,Math.floor(progress*texts.length))):0,eventCount=events.filter(event=>event.end>windowStart&&event.start<windowEnd).length;maxResponse=Math.max(maxResponse,y);points.push({x:sample.second,y,segment:label,segmentIndex:index,relativeSecond:sample.second-start,transcript:texts[transcriptIndex]||"",eventCount});});
    ranges.push({label,start,end});previousEnd=end;
  });return{points,ranges,maxResponse};
}function renderHeatmapChart(vid,segs,winIdx){
  if(charts[vid].heatmap)charts[vid].heatmap.destroy();
  const canvas=document.getElementById(`chart-heatmaps-${vid}`);if(!canvas)return;
  const {points,ranges,maxResponse}=buildAudienceTimeline(segs),minTime=Math.min(...ranges.map(range=>range.start)),maxTime=Math.max(...ranges.map(range=>range.end)),yMax=Math.min(100,Math.max(20,Math.ceil(maxResponse/10)*10));
  charts[vid].heatmap=new Chart(canvas.getContext("2d"),{type:"line",data:{datasets:[{label:"5-second audience response",data:points,parsing:false,borderColor:"#f5e642",backgroundColor:"#f5e64218",borderWidth:2,pointRadius:0,pointHoverRadius:4,pointHitRadius:10,tension:.4,cubicInterpolationMode:"monotone",borderCapStyle:"round",borderJoinStyle:"round",spanGaps:false,fill:false}]},
    options:{responsive:true,maintainAspectRatio:true,animation:false,interaction:{mode:"nearest",intersect:false,axis:"x"},
      plugins:{legend:{display:false},audienceTimelineSegments:{ranges},tooltip:{displayColors:false,callbacks:{
        title:items=>{const point=items[0]?.raw;return point?`${point.segment} · video ${formatVideoTimestamp(point.x)}`:"";},
        label:item=>`5-second audience response: ${fmt(item.raw.y,1)}%`,
        afterLabel:item=>{const point=item.raw,lines=[`Time into performance: ${formatVideoTimestamp(point.relativeSecond)}`,`Laugh events in this 5-second window: ${point.eventCount}`];lines.push(point.transcript&&point.transcript!=="(no speech)"?`Speech: "${point.transcript}"`:"Speech: none detected in this interval");return lines;}
      },bodyFont:{size:12},titleFont:{size:12,weight:"bold"},padding:12}},
      scales:{x:{type:"linear",min:Number.isFinite(minTime)?minTime:0,max:Number.isFinite(maxTime)?maxTime:1,title:{display:true,text:"Original video time",color:"#c9c6b7",font:{weight:"600"}},ticks:{color:"#aaa99d",maxTicksLimit:12,callback:value=>formatVideoTimestamp(value)},grid:{color:"#24241f"}},
        y:{beginAtZero:true,max:yMax,title:{display:true,text:"5-second audience response",color:"#c9c6b7",font:{weight:"600"}},ticks:{color:"#aaa99d",callback:value=>`${value}%`},grid:{color:"#24241f"}}}
    }});
}
function renderSegmentCards(vid,segs,winIdx,gestureData=null) {
  disposeGestureInspectors(vid);
  Object.values(charts[vid].gestureSegs).forEach(chart => chart.destroy());
  charts[vid].gestureSegs = {};
  const grid=document.getElementById(`segments-grid-${vid}`); grid.innerHTML="";
  segs.forEach((seg,i)=>{
    const isW=i===winIdx,id=`seg-${vid}-${i}`,color=PART_COLORS[i%PART_COLORS.length];
    const card=document.createElement("div"); card.className="seg-card"+(isW?" winner":""); card.id=id;
    card.innerHTML=`
      <div class="seg-header" onclick="toggleSeg('${id}')">
        <div class="seg-name" style="color:${color}">${seg.label}</div>
        ${isW?'<div class="seg-winner-badge">🏆 Winner</div>':""}
        <div class="seg-mini-stats">
          <div class="seg-mini-stat"><div class="v">${seg.comedy_score}</div><div class="l">Score</div></div>
          <div class="seg-mini-stat"><div class="v">${fmt(seg.laughs_per_minute,1)}</div><div class="l">Laughs/min</div></div>
          <div class="seg-mini-stat"><div class="v">${fmt(seg.laugh_coverage_pct,1)}%</div><div class="l">Coverage</div></div>
        </div>
        <div class="seg-toggle">▼</div>
      </div>
      <div class="seg-body">
        <div class="mini-cards">
          <div class="mini-card"><div class="v">${seg.total_laugh_events}</div><div class="l">Laugh Events</div></div>
          <div class="mini-card"><div class="v">${fmt(seg.avg_laugh_latency_s,2)}s</div><div class="l">Avg Latency</div></div>
          <div class="mini-card"><div class="v">${fmt(seg.avg_setup_word_count,0)}</div><div class="l">Setup Words</div></div>
          <div class="mini-card"><div class="v">${fmtTime(seg.duration_s)}</div><div class="l">Duration</div></div>
        </div>
        <div class="seg-video-wrap">
          <div class="seg-video-label">// Video Clip — ${seg.label} &nbsp;(${fmtTime(seg.start_s)} – ${fmtTime(seg.end_s)})</div>
          ${seg.clip_url
            ? `<video controls preload="metadata" src="${API_BASE}${seg.clip_url}"></video>`
            : `<div class="seg-video-none">⏳ Video clip not available — clips are generated during analysis</div>`
          }
        </div>
        <div class="chart-box collapsible-graph"><div class="inline-graph-header" onclick="toggleCollapsible('audience-punchline-${vid}-${i}', this)"><h4>Audience Response by Punchline</h4><span class="coll-toggle" aria-hidden="true">▼</span><button class="info-button" type="button" aria-label="About audience response by punchline" onclick="event.stopPropagation();openInfoModal('punchlines')">i</button></div><div class="inline-graph-body" id="audience-punchline-${vid}-${i}" style="display:block"><canvas id="hm-${vid}-${i}"></canvas></div></div>
        <div class="events-wrap">
          <table><thead><tr><th>#</th><th>Time</th><th>Duration</th><th>Intensity</th><th>Latency</th><th>Matched Punchline</th></tr></thead>
          <tbody id="tbody-${vid}-${i}"></tbody></table>
        </div>
        <div class="gesture-segment-panel collapsible-graph" style="margin-top:20px">
          <div class="inline-graph-header" onclick="toggleCollapsible('segment-movement-${vid}-${i}', this)">
            <h4>Movement During This Performance</h4>
            <button class="sync-graph-button" type="button" onclick="event.stopPropagation();openSynchronizedGraph('movement-segment',${vid},${i})">Play with Video</button>
            <span class="coll-toggle" aria-hidden="true">▼</span>
            <button class="info-button" type="button" aria-label="About movement graph" onclick="event.stopPropagation();openInfoModal('movement')">i</button>
          </div>
          <div class="inline-graph-body" id="segment-movement-${vid}-${i}" style="display:block">
            <div class="gesture-metrics-grid" id="gesture-charts-${vid}-${i}"></div>
            <div id="gesture-chart-status-${vid}-${i}" class="gesture-chart-status"></div>
          </div>
        </div>
      </div>`;
    grid.appendChild(card);
    setTimeout(()=>{
      renderSegHeatmap(vid,i,seg,color);
      renderEventsTable(vid,i,seg.laugh_events,segmentPunchlines[vid],seg.start_s);
      renderSegmentGestureChart(vid,i,gestureData);
    },60);
  });
  const legend = document.createElement("div");
  legend.className="metric-guide-link";
  legend.innerHTML=`<button type="button" onclick="openInfoModal('metrics')"><span class="info-button">i</span> What do these performance metrics mean?</button>`;
  grid.appendChild(legend);
}

function toggleSeg(id){document.getElementById(id).classList.toggle("open");}

function renderSegHeatmap(vid,i,seg,color) {
  const key=`${vid}_${i}`; if(charts[vid].segs[key]) charts[vid].segs[key].destroy();
  const el=document.getElementById(`hm-${vid}-${i}`); if(!el) return;
  const ctx=el.getContext("2d"), punchlines=segmentPunchlines[vid];
  let labels,data,bgColors;
  if(punchlines?.length>0){
    labels=punchlines.map(pl=>pl.label);
    data=punchlines.map(pl=>{const sd=pl.segments?.find(s=>s.label===seg.label);return(!sd||!sd.found)?0:+(Math.min(1,sd.combined_peak)*100).toFixed(1);});
    bgColors=punchlines.map((_,j)=>{const v=data[j];return v>60?"#4fffb0bb":v>30?"#f5e642bb":v>0?color+"bb":"#333";});
  } else {
    labels=(seg.heatmap||[]).map((_,j)=>j+1);data=seg.heatmap||[];bgColors=color+"bb";
  }
  charts[vid].segs[key]=new Chart(ctx,{type:"bar",data:{labels,datasets:[{data,backgroundColor:bgColors,borderRadius:4}]},
    options:{
      responsive:true,maintainAspectRatio:true,
      onClick:(evt,elements)=>{
        if(!elements.length||!punchlines?.length) return;
        const plIdx=elements[0].index;
        const pl=punchlines[plIdx];
        const sd=pl?.segments?.find(s=>s.label===seg.label);
        if(!sd||!sd.found) return;
        if(sd.punchline_clip_url){
          openPlModal(sd.punchline_clip_url, pl.label, seg.label, sd.win_start_s||0, sd.win_end_s||8);
        } else {
          alert(`No clip available for "${pl.label}" in ${seg.label} yet.\nRe-run analysis to generate sub-clips.`);
        }
      },
      plugins:{
        legend:{display:false},
        tooltip:{callbacks:{label:ctx2=>{
          const pl=punchlines?.[ctx2.dataIndex],sd=pl?.segments?.find(s=>s.label===seg.label);
          if(!sd||!sd.found) return " Not found";
          const hasClip=sd.punchline_clip_url?" 🎬 Click to play":"";
          return[` Reaction: ${ctx2.parsed.y.toFixed(1)}%`,` 😂 ${(sd.laugh_peak*100).toFixed(0)}%  👏 ${(sd.applause_peak*100).toFixed(0)}%${hasClip}`];
        }}}
      },
      scales:{
        x:{ticks:{color:"#b8b5a6",maxRotation:20,font:{size:10}},grid:{color:"#0a0a08"}},
        y:{ticks:{color:"#b8b5a6",callback:v=>v+"%"},grid:{color:"#0a0a08"},beginAtZero:true,max:100}
      }
    }
  });
  el.style.cursor = punchlines?.length ? "pointer" : "default";
}

// ── Events table ─────────────────────────────────────────────────────────────

function renderEventsTable(vid,i,events,punchlines,start_s=0) {
  const tbody=document.getElementById(`tbody-${vid}-${i}`); if(!tbody) return;
  if(!events?.length){tbody.innerHTML=`<tr><td colspan="6" style="color:var(--muted);text-align:center;padding:14px">No laugh events detected.</td></tr>`;return;}
  function matchPL(text){if(!punchlines?.length||!text) return null;const low=text.toLowerCase();let best=null,hits=0;punchlines.forEach(pl=>{const h=(pl.keywords||[]).filter(kw=>low.includes(kw.toLowerCase())).length;if(h>hits){hits=h;best=pl.label;}});return hits>0?best:null;}
  const groups={};let ui=0;
  events.forEach(e=>{const label=matchPL(e.setup_text),key=label||`__u__${ui++}`;if(!groups[key]) groups[key]={punchlineLabel:label,events:[],firstSetupText:e.setup_text||""};groups[key].events.push(e);});
  let ri=1;
  tbody.innerHTML=Object.values(groups).map(g=>{
    const evs=g.events,dur=evs.reduce((s,e)=>s+(e.laugh_duration_s||0),0),intens=evs.reduce((s,e)=>s+(e.laugh_intensity_mean||0),0)/evs.length,lat=evs.reduce((s,e)=>s+(e.laugh_latency_s||0),0)/evs.length;
    const plCell=g.punchlineLabel?`<span style="color:var(--accent);font-weight:600">${g.punchlineLabel}</span>${evs.length>1?`<span style="font-size:0.68rem;color:var(--muted);margin-left:6px">(${evs.length} bursts)</span>`:""}<div style="font-size:0.7rem;color:var(--muted);margin-top:2px">${g.firstSetupText.slice(0,90)}${g.firstSetupText.length>90?"…":""}</div>`:`<span style="font-size:0.75rem;color:var(--muted)">${g.firstSetupText.slice(0,100)}${g.firstSetupText.length>100?"…":""}</span>`;
    return`<tr><td style="color:var(--muted)">${ri++}</td><td>${fmtTime(evs[0].laugh_start_s - start_s)}</td><td>${fmt(dur,1)}s</td><td>${fmt(intens,3)}</td><td>${fmt(lat,2)}s</td><td style="max-width:260px">${plCell}</td></tr>`;
  }).join("");
}

// ── Punchline data + charts ──────────────────────────────────────────────────

async function loadPunchlineData(vid) {
  const statusEl=document.getElementById(`punchline-status-${vid}`);
  try {
    const ep=vid===3?"/api/punchlines/video3":vid===2?"/api/punchlines/video2":"/api/punchlines/video1";
    const resp=await fetch(`${API_BASE}${ep}`);
    if(!resp.ok){statusEl.textContent="ℹ️ Punchline data not available — run analysis first.";return;}
    const data=await resp.json(); const pa=data.punchline_analysis||[];
    if(!pa.length){statusEl.textContent="ℹ️ No punchlines detected.";return;}
    statusEl.style.display="none"; segmentPunchlines[vid]=pa;
    renderPunchlineChart(vid,pa); renderPunchlineTable(vid,pa);
    if(window._lastSegData?.[vid]){const{segs,winIdx}=window._lastSegData[vid];segs.forEach((seg,i)=>{renderSegHeatmap(vid,i,seg,PART_COLORS[i%PART_COLORS.length]);renderEventsTable(vid,i,seg.laugh_events,pa,seg.start_s);});}
  } catch(e){statusEl.textContent="⚠️ Could not load punchlines: "+e.message;}
}

function renderPunchlineChart(vid,pa) {
  const canvas=document.getElementById(`chart-punchlines-${vid}`); canvas.style.display="block";
  const pLabels=pa.map(p=>p.label),partLabels=(pa[0]?.segments||[]).map(s=>s.label);
  const datasets=partLabels.map((pl,pi)=>({label:pl,data:pa.map(p=>{const seg=p.segments.find(s=>s.label===pl);return(!seg||!seg.found)?0:+(Math.min(1,seg.combined_peak)*100).toFixed(1);}),backgroundColor:PART_COLORS[pi%PART_COLORS.length]+"cc",borderRadius:4}));
  if(punchlineCharts[vid]) punchlineCharts[vid].destroy();
  punchlineCharts[vid]=new Chart(document.getElementById(`chart-punchlines-${vid}`).getContext("2d"),{type:"bar",data:{labels:pLabels,datasets},
    options:{responsive:true,maintainAspectRatio:true,plugins:{legend:{display:false},tooltip:{mode:"index",callbacks:{title:items=>{const pl=pa[items[0]?.dataIndex];return[pl?.label||"Punchline",pl?.description||""];},label:ctx2=>{const performance=ctx2.dataset.label,punchline=pa[ctx2.dataIndex],result=punchline?.segments?.find(segment=>segment.label===performance);if(!result||!result.found)return `${performance}: punchline not found`;return[`${performance}`,`Combined response: ${ctx2.parsed.y.toFixed(1)}%`,`Laughter: ${(Number(result.laugh_peak||0)*100).toFixed(1)}%`,`Applause: ${(Number(result.applause_peak||0)*100).toFixed(1)}%`];}},bodyFont:{size:12},titleFont:{size:12,weight:"bold"},padding:12,maxWidth:420}},
    scales:{x:{ticks:{color:"#b8b5a6",maxRotation:20},grid:{color:"#1a1a17"}},y:{ticks:{color:"#b8b5a6",callback:v=>v+"%"},grid:{color:"#1a1a17"},beginAtZero:true,max:100}}}});
  document.getElementById(`punchline-legend-${vid}`).innerHTML=partLabels.map((lbl,i)=>`<div class="pl-legend-item"><div class="pl-dot" style="background:${PART_COLORS[i%PART_COLORS.length]}"></div>${lbl}</div>`).join("");
}

function renderPunchlineTable(vid,pa) {
  const wrap=document.getElementById(`punchline-table-wrap-${vid}`);
  const thead=`<thead><tr><th>Punchline</th><th>Description</th><th>Best Part</th></tr></thead>`;
  const tbody=pa.map((pl)=>{
    const found=pl.segments.filter(s=>s.found),best=found.length?found.reduce((a,b)=>a.combined_peak>b.combined_peak?a:b):null;
    return`<tr><td style="font-weight:600;font-size:0.78rem">${pl.label}</td><td style="font-size:0.75rem;color:var(--muted)">${pl.description}</td><td style="font-weight:700;color:var(--gold)">${best?best.label:"—"}</td></tr>`;
  }).join("");
  wrap.innerHTML=`<div style="overflow-x:auto"><table class="punchline-table">${thead}<tbody>${tbody}</tbody></table></div>`;
}

// ── Punchline clip modal ─────────────────────────────────────────────────────

function openPlModal(clipUrl, plLabel, segLabel, winStart, winEnd) {
  const video = document.getElementById("plModalVideo");
  document.getElementById("plModalTitle").textContent = plLabel;
  document.getElementById("plModalSub").textContent = `${segLabel} — punchline window`;
  document.getElementById("plModalFooter").textContent =
    `Window: ${fmtTime(winStart)} – ${fmtTime(winEnd)} (relative to segment)`;
  video.src = `${API_BASE}${clipUrl}`;
  video.load();
  document.getElementById("plModal").classList.add("open");
}

function closePlModal(e) {
  if (e.target === document.getElementById("plModal")) closePlModalDirect();
}

function closePlModalDirect() {
  const video = document.getElementById("plModalVideo");
  video.pause();
  video.src = "";
  document.getElementById("plModal").classList.remove("open");
}

document.addEventListener("keydown", e => { if (e.key === "Escape") closePlModalDirect(); });

// ── Per-segment gesture charts ───────────────────────────────────────────────

const GESTURE_METRICS = [
  {key:"arm_velocity", label:"Arm Velocity", unit:"Normalized distance / second", description:"Rate of change of average elbow-to-body-center distance."},
  {key:"arm_spread", label:"Arm Spread", unit:"Normalized distance", description:"Distance between the left and right elbows."},
  {key:"torso_tilt", label:"Torso Tilt", unit:"Normalized distance", description:"Distance between shoulder and hip midpoints; the detector does not calculate an angle."},
  {key:"body_center_velocity", label:"Body Center Velocity (BCV)", unit:"Normalized distance / second", description:"Rate of movement of the body center."},
  {key:"hand_velocity", label:"Hand Separation Velocity", unit:"Normalized distance / second", description:"Rate of change of the distance between hands."},
];
const selectedGestureMetrics = new Set(GESTURE_METRICS.map(metric => metric.key));
const GESTURE_COLORS = ["#f5e642","#ff8a4c","#60a5fa","#4fffb0","#c084fc"];

function normalizeGestureData(data) {
  if (!data) return null;
  const source = data.per_second_metrics || data.segments || {};
  const metrics = {};
  Object.entries(source).forEach(([label, segment]) => {
    const rows = Array.isArray(segment) ? segment : segment?.seconds;
    if (Array.isArray(rows) && rows.length) {
      metrics[label] = rows.filter(row => Number.isFinite(row.second)).slice().sort((a,b) => a.second - b.second);
    }
  });
  const full = Array.isArray(data.full_timeline) ? data.full_timeline.filter(row => Number.isFinite(row.second)).slice().sort((a,b) => a.second-b.second) : [];
  return full.length || Object.values(metrics).some(rows => rows.length)
    ? {metadata: data.metadata || {}, per_second_metrics: metrics, full_timeline:full,
       segment_ranges:data.segment_ranges || Object.entries(data.segments || {}).map(([label,segment]) => ({label,...segment.time_range})).filter(range => Number.isFinite(range.start) && Number.isFinite(range.end))} : null;
}

function renderSegmentGestureChart(vid, segIdx, gestureData) {
  return renderGestureInspector(vid, segIdx, gestureData);
}

function gestureVideoUrl(vid) {
  return videoUrl(vid);
}

async function loadGestureData(vid=activeGestureVideo) {
  const statusEl = document.getElementById("gesture-status");
  const url = gestureVideoUrl(vid);
  const requestId = gestureRequestIds[vid] = (gestureRequestIds[vid] || 0) + 1;
  if (gestureByVideo[vid]?.metadata?.video_url && gestureByVideo[vid].metadata.video_url !== url) delete gestureByVideo[vid];
  if (vid === activeGestureVideo && !gestureByVideo[vid]) statusEl.textContent = "Loading saved full-video gesture results…";
  try {
    const query = new URLSearchParams({url,segments:JSON.stringify(getSegments(vid))});
    const resp = await fetch(`${API_BASE}/api/gesture/results?${query}`, {cache:"no-store", signal:AbortSignal.timeout(15000)});
    if (requestId !== gestureRequestIds[vid] || url !== gestureVideoUrl(vid)) return;
    if (!resp.ok) {
      if (vid === activeGestureVideo && !gestureByVideo[vid]) renderGestureChart(null);
      return;
    }
    const normalized = normalizeGestureData(await resp.json());
    if (requestId !== gestureRequestIds[vid] || url !== gestureVideoUrl(vid)) return;
    if (normalized?.metadata?.video_url && normalized.metadata.video_url !== url) throw new Error("The saved results do not match this video.");
    gestureByVideo[vid] = normalized;
    if (vid === activeGestureVideo) renderGestureChart(normalized);
  } catch(e) {
    if (requestId === gestureRequestIds[vid] && vid === activeGestureVideo && !gestureByVideo[vid]) statusEl.textContent = e.name === "TimeoutError"
      ? "Loading saved results timed out. Results will appear when analysis finishes."
      : "Could not load gesture results: " + e.message;
  }
}

function renderGestureChart(data, error=null) {
  const container = document.getElementById("gesture-charts");
  const statusEl = document.getElementById("gesture-status");
  if (!container) return;
  Object.values(gestureCharts).forEach(chart => chart.destroy());
  gestureCharts = {};
  const normalized = normalizeGestureData(data);
  const entries = Object.entries(normalized?.per_second_metrics || {});
  container.innerHTML = "";
  if (!entries.length && !normalized?.full_timeline?.length) {
    statusEl.textContent = error ? `Gesture analysis failed: ${error}` : `Click Analyze for Video ${activeGestureVideo} to load results.`;
    return;
  }
  container.innerHTML = `<div class="gesture-overview-card">
    <div class="gesture-controls">
      <button type="button" onclick="selectGestureMetrics(true)">Select all</button>
      <button type="button" onclick="selectGestureMetrics(false)">Clear all</button>
    </div>
    <div class="gesture-metric-options">${GESTURE_METRICS.map((metric,i) => `
      <label title="${metric.description}">
        <input type="checkbox" value="${metric.key}" ${selectedGestureMetrics.has(metric.key) ? "checked" : ""} onchange="toggleGestureMetric(this.value,this.checked)">
        <span class="gesture-color" style="background:${GESTURE_COLORS[i]}"></span>${metric.label}
      </label>`).join("")}</div>
    <p class="gesture-overview-note">One line per selected metric across the full video timeline. Vertical dashed lines mark segment boundaries; shaded areas are outside selected segments. Breaks indicate unavailable measurements. Values use normalized image coordinates and rates.</p>
    <div class="gesture-overview-chart"><canvas id="chart-gesture"></canvas></div>
  </div>`;
  // Overlapping ranges still contribute only one observation per video second.
  const rangeLegend=document.createElement('div');rangeLegend.className='gesture-segment-legend';
  (normalized.segment_ranges || []).forEach(range=>{
    const item=document.createElement('span');item.textContent=`${range.label.replaceAll('_',' ')}: ${range.start}–${range.end}s`;
    rangeLegend.appendChild(item);
  });
  container.querySelector('.gesture-overview-note').after(rangeLegend);
  const observations = new Map();
  entries.forEach(([segment,rows]) => rows.forEach(row => {
    if (!observations.has(row.second)) observations.set(row.second,{row,segment});
  }));
  (normalized.full_timeline || []).forEach(row => observations.set(row.second,{row,segment:observations.get(row.second)?.segment || 'Full video'}));
  const timeline = [...observations.values()].sort((a,b) => a.row.second-b.row.second);
  const datasets = GESTURE_METRICS.map((metric,i) => ({
    label:metric.label, metricKey:metric.key, metricUnit:metric.unit,
    data:timeline.flatMap(({row,segment},j) => {
      const point = {x:row.second, y:Number.isFinite(row[metric.key]) ? row[metric.key] : null, videoSecond:row.second, segment};
      return j && row.second-timeline[j-1].row.second > 1
        ? [{x:timeline[j-1].row.second+1, y:null},point] : [point];
    }),
    borderColor:GESTURE_COLORS[i], backgroundColor:"transparent",
    borderWidth:1.5, spanGaps:false,
    pointRadius:0, pointHitRadius:6, tension:0,
    stepped:metric.key === "hands_detected",
    hidden:!selectedGestureMetrics.has(metric.key),
    yAxisID:metric.key === "hands_detected" ? "yCount" : "y",
  }));
  const selectedRanges=(normalized.segment_ranges || []).filter(range=>Number.isFinite(Number(range.start))&&Number.isFinite(Number(range.end))&&Number(range.end)>Number(range.start));
  const firstSelectedSecond=selectedRanges.length?Math.min(...selectedRanges.map(range=>Number(range.start))):timeline[0]?.row.second??0;
  const lastSelectedSecond=selectedRanges.length?Math.max(...selectedRanges.map(range=>Number(range.end))):timeline.at(-1)?.row.second??normalized.metadata.duration_s??1;
  gestureCharts.overview = new Chart(document.getElementById("chart-gesture").getContext("2d"), {
    type:"line", data:{datasets},
    options:{responsive:true, maintainAspectRatio:false, animation:false,
      interaction:{mode:"nearest", intersect:false},
      plugins:{gestureSegments:{ranges:normalized.segment_ranges || []}, legend:{display:false}, tooltip:{callbacks:{
        title:items => {const point=items[0]?.raw;return `${point?.segment ?? "Full video"} · ${formatVideoTimestamp(point?.videoSecond)}`;},
        label:ctx => `${ctx.dataset.label}: ${ctx.raw.y == null ? "Unavailable" : ctx.dataset.metricKey === "hands_detected" ? ctx.raw.y : ctx.raw.y.toFixed(4)}`,
        afterLabel:ctx => [`Unit: ${ctx.dataset.metricUnit}`,"Open this performance card to inspect supporting frames."],
      }}},
      scales:{
        x:{type:"linear", min:firstSelectedSecond, max:lastSelectedSecond, title:{display:true,text:"Original video time",color:"#aaa99d"},ticks:{color:"#aaa99d",callback:value=>formatVideoTimestamp(value)},grid:{color:"#24241f"}},
        y:{beginAtZero:true,title:{display:true,text:"Normalized value / rate",color:"#aaa99d"},ticks:{color:"#aaa99d"},grid:{color:"#24241f"}},
        yCount:{position:"right",beginAtZero:true,display:selectedGestureMetrics.has("hands_detected"),title:{display:true,text:"Hand count",color:"#aaa99d"},ticks:{color:"#aaa99d",precision:0},grid:{drawOnChartArea:false}},
      },
    },
  });
  gestureCharts.overview.gestureSegmentCount = entries.length;
  updateGestureMetricVisibility();
}

function toggleGestureMetric(key, visible) {
  if (visible) selectedGestureMetrics.add(key); else selectedGestureMetrics.delete(key);
  updateGestureMetricVisibility();
}

function selectGestureMetrics(visible) {
  selectedGestureMetrics.clear();
  if (visible) GESTURE_METRICS.forEach(metric => selectedGestureMetrics.add(metric.key));
  document.querySelectorAll('#gesture-charts input[type="checkbox"]').forEach(input => {input.checked=visible;});
  updateGestureMetricVisibility();
}

function updateGestureMetricVisibility() {
  const chart = gestureCharts.overview;
  if (!chart) return;
  chart.data.datasets.forEach((dataset,i) => chart.setDatasetVisibility(i,selectedGestureMetrics.has(dataset.metricKey)));
  chart.options.scales.yCount.display = selectedGestureMetrics.has("hands_detected");
  chart.update("none");
  const segments = chart.gestureSegmentCount;
  document.getElementById("gesture-status").textContent = selectedGestureMetrics.size
    ? `Video ${activeGestureVideo} · ${segments} segments · ${selectedGestureMetrics.size} of ${GESTURE_METRICS.length} metrics selected. Missing detections appear as breaks, not zeros.`
    : "No metrics selected. Check a metric above to show its plots.";
}

function fmt(n,d=1){return(n!=null)?Number(n).toFixed(d):"—";}
function fmtTime(s){if(s==null)return"—";const m=Math.floor(s/60),sec=Math.floor(s%60);return`${m}:${String(sec).padStart(2,"0")}`;}
function setStatus(vid,t,d){document.getElementById(`status-title-${vid}`).textContent=t;document.getElementById(`status-detail-${vid}`).textContent=d;document.getElementById(`status-bar-${vid}`).classList.add("visible");document.getElementById(`results-${vid}`).style.display="none";}
function hideStatus(vid){document.getElementById(`status-bar-${vid}`).classList.remove("visible");}
function showError(vid,m){const el=document.getElementById(`error-box-${vid}`);el.textContent="⚠ "+m;el.classList.add("visible");}

// ── Collapsible sections ─────────────────────────────────────────────────────
function toggleCollapsible(id, header) {
  const body = document.getElementById(id);
  const toggle = header.querySelector('.coll-toggle');
  const open = body.style.display === 'none';
  body.style.display = open ? 'block' : 'none';
  toggle.style.transform = open ? 'rotate(180deg)' : '';
}


const INFO_CONTENT = {
  metrics: {
    title: "Performance metrics",
    body: '<dl class="info-list"><dt>Laugh Events</dt><dd>Separate, continuous laughter bursts detected by YAMNet.</dd><dt>Average Latency</dt><dd>Time between the end of a joke and the start of laughter. A longer gap can indicate that the audience needed more time to process the joke.</dd><dt>Setup Words</dt><dd>Average number of spoken words in the eight seconds before each laugh.</dd><dt>Coverage</dt><dd>Total seconds containing laughter divided by the performance duration, shown as a percentage.</dd><dt>Score</dt><dd>A comparison aid calculated from laugh rate, average intensity, average duration, and a fixed 10-point baseline. The result is capped at 100.</dd></dl><p class="info-note">These values are model estimates. Use them to compare performances and confirm important moments by watching the video.</p>'
  },
  punchlines: {
    title: "Punchline Comparison",
    body: "<p>Compares the audience response after each matched punchline across performances. Higher bars indicate a stronger detected combination of laughter and applause.</p>"
  },
  audience: {
    title: "Audience Reaction Over Time",
    body: "<p>Shows a centered five-second rolling average of detected laughter strength on the original video timeline. Dashed lines mark performance boundaries. Rounded hills reveal sustained reactions more clearly than individual detection spikes.</p><p class='info-note'>Every performance uses the same absolute YAMNet intensity scale, so hill height and width can be compared directly within this video.</p>"
  },
  movement: {
    title: "Movement Over Time",
    body: "<p>Shows the selected body-movement measurements across the video. Use the checkboxes to focus on one or more delivery features, then click a point to inspect the supporting video frame.</p>"
  }
};

function openInfoModal(topic="metrics") {
  const content=INFO_CONTENT[topic] || INFO_CONTENT.metrics;
  document.getElementById("info-modal-title").textContent=content.title;
  document.getElementById("info-modal-body").innerHTML=content.body;
  document.getElementById("info-modal").classList.add("open");
  document.body.classList.add("modal-open");
  document.querySelector(".info-modal-close")?.focus();
}

function closeInfoModal(event) {
  if(event && event.target !== document.getElementById("info-modal")) return;
  document.getElementById("info-modal")?.classList.remove("open");
  document.body.classList.remove("modal-open");
}
