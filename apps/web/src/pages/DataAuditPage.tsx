import {PortalAccountHeader,PortalWorkspaceSelectors} from '../components/PortalAccountHeader';
import {Recommendations} from '../components/Recommendations';
import {DirectoryAccess} from '../components/DirectoryAccess';
import {useEffect,useState,useRef} from 'react';
import type {AuditAccount} from '../auth';
import {canRunAudits} from '../portalRoles';
import {loadDataAudit,loadLicenseEvidence,loadScanHistory,loadCompareHistory,loadStarterScan,startStarterScan,
  type DataAudit,type LicenseEvidencePage,type ScanHistoryItem} from '../api';
import {AuditCompare} from '../components/AuditCompare';
import {AuditExplorer} from '../components/AuditExplorer';
import {ThemeToggle} from '../components/ThemeToggle';
import {auditComparePath,clearAuditDestination} from '../auditNavigation';
import {ConditionalAccessDetails,NamedLocationDetails,sourceRecord} from '../components/AuditPolicyDetails';

const date=(value:string|null|undefined)=>value?new Date(value).toLocaleString():'—';
const reason:Record<string,string>={parentCollectionIncomplete:'The parent policy inventory is incomplete; dependent evidence cannot be complete.',incompleteSettingDefinitions:'Microsoft returned incomplete setting definitions. This dataset is incomplete.',missingAccess:'Microsoft denied access. Review source permissions and tenant consent.',
  authenticationUnavailable:'The tenant connection could not authenticate.',throttled:'Microsoft throttled collection. Start another audit after the service recovers.',
  sourceUnavailable:'The source could not be reached.',invalidResponse:'The source returned data that could not be safely recorded.',
  invalidPagingLink:'The source returned an invalid paging link.',workerInterrupted:'Collection was interrupted repeatedly.'};

export function DataAuditPage({account,onSignOut,scanId}:{account:AuditAccount;onSignOut:()=>void;scanId?:string}){
  const comparePage=window.location.pathname===auditComparePath;
  const recommendationsPage=window.location.pathname.endsWith('/recommendations');
  const directoryPage=window.location.pathname.endsWith('/directory-access');
  const licensePage=window.location.pathname.endsWith('/licenses');
  const query=new URLSearchParams(window.location.search);
  const provider=['google','aws'].includes(query.get('provider')??'')?query.get('provider')!:'microsoft';
  const requestedDataset=query.get('dataset');
  useEffect(()=>{clearAuditDestination();},[]);
  const [report,setReport]=useState<DataAudit>(),[history,setHistory]=useState<ScanHistoryItem[]>([]);
  const [loadingHistory,setLoadingHistory]=useState(true);
  const initialized=useRef(false);
  const [error,setError]=useState(''),[refresh,setRefresh]=useState(0);
  const [subscriptionId,setSubscriptionId]=useState(''),[auditRunning,setAuditRunning]=useState(false),[auditError,setAuditError]=useState('');
  const [showAuditForm,setShowAuditForm]=useState(false);
  const [dataType,setDataType]=useState<string>(licensePage?(query.get('view')==='assigned'?'licenseAssignments':'licenses'):requestedDataset??'conditionalAccess');
  const [page,setPage]=useState(1),[search,setSearch]=useState(''),[skuId,setSkuId]=useState(query.get('skuId')??'');
  const [locations,setLocations]=useState(new Map<string,string>()),[referenceError,setReferenceError]=useState('');
  const [evidence,setEvidence]=useState<LicenseEvidencePage>(),[loading,setLoading]=useState(false),[dataError,setDataError]=useState('');
  const viewer=!canRunAudits(account);
  const partner='kind' in account&&account.kind==='partner';
  const active=!!report&&['queued','running'].includes(report.audit.Status);
  const progress=JSON.stringify(report?.collections);
  useEffect(()=>{
    const controller=new AbortController();
    let cancelled=false;
    setLoadingHistory(true);
    void (comparePage?loadCompareHistory(account,controller.signal):loadScanHistory(account)).then(async rows=>{
      if(cancelled)return;
      setHistory(rows);
      setLoadingHistory(false);
      if(comparePage)return;
      const prior=rows.find(row=>row.auditScope!=='licensing'&&row.purpose!=='purview-verification');
      if(prior){
        const scan=await loadStarterScan(account,prior.scanId);
        if(!cancelled&&scan.subscriptionId)setSubscriptionId(current=>current||scan.subscriptionId!);
      }
    }).catch(err=>{if(!cancelled){
      setLoadingHistory(false);
      setError(comparePage?(err instanceof Error?err.message:'Audit comparison history could not be loaded.'):
        'Audit history or the previous audit settings could not be loaded.');
    }});
    return()=>{cancelled=true;controller.abort();};
  },[account,refresh,active,comparePage]);
  useEffect(()=>{
    if(!scanId)return;
    let cancelled=false,timer:ReturnType<typeof setTimeout>;
    const load=async()=>{
      try{
        const result=await loadDataAudit(account,scanId);
        if(cancelled)return;
        if(!initialized.current){
          if(!licensePage&&!requestedDataset)setDataType(result.audit.Scope==='tenant'?'conditionalAccess':'licenses');
          initialized.current=true;
        }
        setReport(result);setError('');
        if(['queued','running'].includes(result.audit.Status))timer=setTimeout(()=>void load(),5000);
      }catch(err){if(!cancelled)setError(err instanceof Error?err.message:'Audit could not be loaded.');}
    };
    void load();
    return()=>{cancelled=true;clearTimeout(timer);};
  },[account,scanId,refresh]);
  useEffect(()=>{
    if(directoryPage||recommendationsPage||!scanId||!report||(!licensePage&&report.audit.Scope==='tenant')||(licensePage&&provider!=='microsoft'))return;
    let cancelled=false;
    setLoading(true);setEvidence(undefined);setDataError('');
    const timer=setTimeout(()=>{
      void loadLicenseEvidence(account,scanId,dataType,page,search,skuId).then(result=>{if(!cancelled)setEvidence(result);})
        .catch(err=>{if(!cancelled)setDataError(err instanceof Error?err.message:'Data could not be loaded.');})
        .finally(()=>{if(!cancelled)setLoading(false);});
    },250);
    return()=>{cancelled=true;clearTimeout(timer);};
  },[account,scanId,dataType,page,search,skuId,progress,refresh]);
  useEffect(()=>{
    if(directoryPage||recommendationsPage||!scanId||!report||dataType!=='conditionalAccess'||licensePage||report.audit.Scope==='tenant')return;
    let cancelled=false;
    setLocations(new Map());setReferenceError('');
    void (async()=>{
      const names=new Map<string,string>();
      for(let next=1;!cancelled;next++){
        const result=await loadLicenseEvidence(account,scanId,'namedLocations',next,'','');
        for(const row of result.rows){const source=sourceRecord(row);if(row.SourceId)names.set(row.SourceId.toLowerCase(),String(row.DisplayName??source.displayName??row.SourceId));}
        if(next*result.pageSize>=result.total)break;
      }
      if(!cancelled)setLocations(names);
    })().catch(()=>{if(!cancelled)setReferenceError('Location names could not be loaded. Saved location IDs are shown instead.');});
    return()=>{cancelled=true;};
  },[account,scanId,dataType,licensePage,progress,refresh]);
  const startAudit=async()=>{
    setAuditRunning(true);setAuditError('');
    try{
      const result=await startStarterScan(account,subscriptionId.trim());
      window.location.assign(`/${result.auditScope?'audit-data':'reports'}/${encodeURIComponent(result.scanId)}`);
    }catch(err){setAuditError(err instanceof Error?err.message:'The audit could not be started.');setAuditRunning(false);}
  };
  const anchorId=history.find(item=>item.scanId===query.get('audit')&&item.auditScope)?.scanId;
  const verification=report?.audit.CollectorVersion==='purview-dev-verification';
  const latestAuditId=history.find(item=>item.purpose!=='purview-verification'&&!!item.auditScope)?.scanId;
  const currentId=(verification?undefined:scanId)??(comparePage?anchorId:undefined)??latestAuditId;
  const auditHref=currentId?`/audit-data/${encodeURIComponent(currentId)}`:'/audit-data';
  const compareHref=currentId?`${auditComparePath}?audit=${encodeURIComponent(currentId)}`:auditComparePath;
  const licensesHref=`${auditHref}/licenses`;
  const licenseLink=(type:string,sku?:string)=>`${licensesHref}?${new URLSearchParams({provider:'microsoft',view:type==='licenseAssignments'?'assigned':'summary',...(sku?{skuId:sku}:{})})}`;
  const datasetLink=(type:string)=>type==='licenses'||type==='licenseAssignments'?licenseLink(type):`${auditHref}?${new URLSearchParams({dataset:type})}`;
  const changeTab=(type:string)=>window.location.assign(licenseLink(type));
  const collection=report?.collections.find(c=>c.DataType===dataType);
  const auditForm=<div aria-labelledby="run-audit-title"><h2 id="run-audit-title">Run tenant audit</h2>
    <p>Collect identity, device, Azure, security, backup, and licensing evidence. DLP is included for tenants with Purview collection enabled.</p>
    <label className="management-field">Azure subscription ID<input value={subscriptionId} onChange={event=>setSubscriptionId(event.target.value)} autoComplete="off" placeholder="Subscription used for Azure audit collection"/></label>
    <div className="report-actions"><button className="step-action" disabled={viewer||auditRunning||!(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(subscriptionId.trim()))} onClick={()=>void startAudit()}>{auditRunning?'Running audit…':'Run audit'}</button></div>
    {auditError?<p role="alert" className="auth-error">{auditError}</p>:null}
  </div>;
  return <main className="report-page"><nav className="nav" aria-label="Audit navigation">
    <a className="brand" href="/"><img className="brand-mark" src="/brand/nsosquare.png" alt="" width="40" height="40"/><span className="brand-name">NSO Audit</span></a>
    <div className="nav-actions"><PortalAccountHeader username={account.username} role={'kind' in account?account.role:'microsoft'}/><ThemeToggle/><button className="text-button" onClick={onSignOut}>Sign out</button></div>
  </nav><section className="report-shell audit-data-page">
    <PortalWorkspaceSelectors/>
    <nav className="audit-workspace-menu" aria-label="Workspace menu"><a href="/audit-data" aria-current={!scanId&&!comparePage?'page':undefined}>Audits</a>
      {currentId?<a href={auditHref} aria-current={scanId===currentId&&!licensePage&&!recommendationsPage&&!directoryPage?'page':undefined}>Current audit</a>:null}<a href={compareHref} aria-current={comparePage?'page':undefined}>Audit Compare</a>
      {currentId?<><a href={`${auditHref}/recommendations`} aria-current={recommendationsPage?'page':undefined}>Recommendations</a><a href={licensesHref} aria-current={licensePage?'page':undefined}>Licenses</a><a href={`${auditHref}/directory-access`} aria-current={directoryPage?'page':undefined}>Users, Groups &amp; Roles</a></>:partner?<span>No saved audits</span>:<span>Licenses · run an audit first</span>}
      {!partner&&<a href="/onboarding">Connection settings</a>}</nav>
    <p className="eyebrow">Tenant audit data</p><h1>{comparePage?'Audit Compare':directoryPage?'Users, Groups & Roles':recommendationsPage?'Recommendations':licensePage?'Licenses':verification?'Purview DLP verification':scanId?'Audit snapshot':'Audit collection'}</h1>
    <p>Tenant ID: {account.tenantId}</p>
    {comparePage?<>{error?<p role="alert" className="auth-error">{error}</p>:<AuditCompare account={account} history={history} loadingHistory={loadingHistory} {...(anchorId?{anchorId}:{})}/>}</>:<>
    {!scanId?<section>{!partner&&auditForm}
      {!partner&&<div className="report-actions"><button className="detail-button" onClick={()=>setRefresh(n=>n+1)}>Refresh</button><a className="detail-button" href="/onboarding">Connection settings</a></div>}
      <h2>Audit data</h2><p>Each run collects timestamped configuration, scores, recommendations, licenses and user assignments into the audit database. Collection progress and missing access are reported separately for each dataset.</p>
      <p>DLP collection requires an enabled Purview connection. Labels, retention, insider risk, threat and alert policies, and Sentinel connectors are not collected yet.</p>
    </section>:<><p>{verification?'This Dev verification run requested DLP policies and rules only. Run a tenant audit to collect the broader tenant evidence.':'Saved tenant audit evidence. Every dataset below belongs to this audit and retains its collection timestamp.'}</p>
      <div className="report-actions">{licensePage?<a className="detail-button" href={auditHref}>Back to audit</a>:null}{!viewer&&<button className="step-action" type="button" aria-expanded={showAuditForm} onClick={()=>setShowAuditForm(open=>!open)}>{showAuditForm?'Hide audit form':'Run tenant audit'}</button>}
        <button className="detail-button" onClick={()=>setRefresh(n=>n+1)}>Refresh</button></div>
      {!viewer&&showAuditForm?auditForm:null}</>}
    {viewer?<p>You have read-only access to saved audits.</p>:null}
    {error?<p role="alert" className="auth-error">{error}</p>:null}
    {scanId&&!report&&!error?<p role="status">Loading audit…</p>:null}
    {licensePage?<nav className="audit-provider-tabs" aria-label="License providers">{[['microsoft','Microsoft 365'],['google','Google Workspace'],['aws','AWS']].map(([id,name])=><a key={id} href={`${licensesHref}?provider=${id}`} aria-current={provider===id?'page':undefined}>{name}</a>)}</nav>:null}
    {licensePage&&provider!=='microsoft'?<section className="audit-provider-empty"><h2>{provider==='google'?'Google Workspace':'AWS'} licenses</h2><p>License collection for this provider is not available yet. No license data for this provider is shown in this audit.</p><a href={auditHref}>Back to audit</a></section>:null}
    {directoryPage&&report?<DirectoryAccess key={report.audit.ScanId} account={account} report={report} refresh={refresh}/>:recommendationsPage&&report?<Recommendations account={account} report={report} refresh={refresh}/>:report&&!licensePage&&report.audit.Scope==='tenant'?<AuditExplorer key={`${account.tenantId}:${scanId}`} account={account} report={report} refresh={refresh}/>:report?<><section className="audit-run-summary" aria-label="Audit summary">
      <h2>Audit summary</h2><dl><dt>Audit ID</dt><dd>{report.audit.ScanId}</dd><dt>Status</dt><dd>{report.audit.Status}</dd>
        <dt>Created</dt><dd>{date(report.audit.CreatedAtUtc)}</dd><dt>Started</dt><dd>{date(report.audit.StartedAtUtc)}</dd>
        <dt>Completed</dt><dd>{date(report.audit.CompletedAtUtc)}</dd></dl>
      {active?<p role="status">Collection is queued or running. You can leave this page and return later. Progress refreshes automatically.</p>:null}
      {!licensePage?<ul>{report.collections.map(item=><li key={item.DataType}><a href={datasetLink(item.DataType)}>{item.Label??(item.DataType==='licenses'?'License summary':item.DataType==='licenseAssignments'?'User license assignments':item.DataType)}</a>: {item.Status} · {item.RecordCount} records
        {item.ErrorCode?<p role="status">{reason[item.ErrorCode]??`Collection failed (${item.ErrorCode}).`} {item.RecordCount?'Saved rows are incomplete.':''}</p>:null}</li>)}</ul>:null}
    </section>{!licensePage||provider==='microsoft'?<section aria-label="Audit evidence"><h2>{licensePage?(dataType==='licenseAssignments'?'Assigned users':'Microsoft 365 licenses'):collection?.Label??dataType}</h2>
      {!licensePage&&report.audit.Scope==='tenant'?<label className="management-field">Dataset<select aria-label="Dataset" value={dataType} onChange={event=>window.location.assign(datasetLink(event.target.value))}>
        {report.collections.filter(item=>item.DataType!=='licenses'&&item.DataType!=='licenseAssignments').map(item=><option value={item.DataType} key={item.DataType}>{item.Label??item.DataType} ({item.RecordCount})</option>)}
      </select></label>:null}
      {licensePage&&collection?<p role="status">Dataset status: {collection.Status}. {collection.ErrorCode?(reason[collection.ErrorCode]??`Collection failed (${collection.ErrorCode}).`):null}</p>:null}
      {licensePage?<div className="report-actions"><button className="detail-button" aria-pressed={dataType==='licenses'} onClick={()=>changeTab('licenses')}>License summary</button>
        <button className="detail-button" aria-pressed={dataType==='licenseAssignments'} onClick={()=>changeTab('licenseAssignments')}>Assigned users</button></div>:null}
      {dataType==='licenses'||dataType==='licenseAssignments'?<p>Products display their SKU when a friendly product name is unavailable. Assignment rows include direct, group, unknown, and error states; their count is not a unique-user total.</p>:null}
      <label className="management-field">Search audit data<input type="search" maxLength={200} value={search} onChange={event=>{setSearch(event.target.value);setPage(1);}}/></label>
      {skuId?<p>Filtered to SKU {skuId}. <button className="text-button" onClick={()=>{setSkuId('');setPage(1);const params=new URLSearchParams(window.location.search);params.delete('skuId');window.history.replaceState({},'',`${window.location.pathname}?${params}`);}}>Clear license filter</button></p>:null}
      {loading?<p role="status">Loading saved evidence…</p>:null}
      {dataError?<p role="alert">{dataError}</p>:null}
      {referenceError?<p role="status">{referenceError}</p>:null}
      {evidence?<><p>{evidence.total} matching records. {collection?.Status!=='complete'?'Collection is incomplete; these rows are not a full inventory.':''}</p>
      {dataType==='conditionalAccess'?<ConditionalAccessDetails rows={evidence.rows} locations={locations}/>:dataType==='namedLocations'?<NamedLocationDetails rows={evidence.rows}/>:<div className="audit-table-scroll"><table className="audit-evidence-table"><thead><tr>{dataType!=='licenses'&&dataType!=='licenseAssignments'?<><th>Name / source ID</th><th>State</th><th>Collected</th><th>Configuration evidence</th></>:dataType==='licenses'?<>
        <th>Product / SKU</th><th>Enabled units</th><th>Assigned units</th><th>Suspended / warning</th><th>Status</th><th>Applies to</th><th>Collected</th><th>Users</th>
      </>:<><th>User</th><th>Product / SKU</th><th>Assignment type</th><th>Group ID</th><th>State / error</th><th>Source updated</th><th>Collected</th></>}</tr></thead>
        <tbody>{evidence.rows.map(row=><tr key={row.SourceId??`${row.UserId}:${row.SkuId}:${row.AssignmentSource}`}>
          {dataType!=='licenses'&&dataType!=='licenseAssignments'?<><td>{row.DisplayName??row.SourceId}<small>{row.ParentSourceId?`Policy: ${row.ParentSourceId} / Record: ${row.ChildSourceId}`:row.SourceId}</small></td><td>{row.State??'—'}</td><td>{date(row.CollectedAtUtc)}</td><td><pre className="audit-source-json">{row.SourceJson?JSON.stringify(JSON.parse(row.SourceJson),null,2):'—'}</pre></td></>:dataType==='licenses'?<><td>{row.ProductName??row.SkuPartNumber??row.SkuId}<small>{row.SkuId}</small></td><td>{row.EnabledUnits??'—'}</td>
            <td>{row.ConsumedUnits??'—'}</td><td>{row.SuspendedUnits??'—'} / {row.WarningUnits??'—'}</td><td>{row.CapabilityStatus??'—'}</td><td>{row.AppliesTo??'—'}</td>
            <td>{date(row.CollectedAtUtc)}</td><td><button className="text-button" onClick={()=>window.location.assign(licenseLink('licenseAssignments',row.SkuId))}>View users</button></td></>:
          <><td>{row.Email??row.UserPrincipalName??row.UserId}<small>{row.DisplayName}</small></td><td>{row.ProductName??row.SkuPartNumber??row.SkuId}</td><td>{row.AssignmentType}</td>
            <td>{row.AssignmentType==='group'?row.AssignmentSource:'—'}</td><td>{row.AssignmentState??'Unknown'}{row.AssignmentError?` / ${row.AssignmentError}`:''}</td>
            <td>{date(row.SourceUpdatedAtUtc)}</td><td>{date(row.CollectedAtUtc)}</td></>}
        </tr>)}</tbody></table></div>}
        {!evidence.rows.length?<p>{collection?.Status==='complete'?'No matching records in this snapshot.':'No matching evidence has been saved yet.'}</p>:null}
        <div className="report-actions"><button className="detail-button" disabled={page===1} onClick={()=>setPage(p=>p-1)}>Previous</button><span>Page {page}</span>
          <button className="detail-button" disabled={page*evidence.pageSize>=evidence.total} onClick={()=>setPage(p=>p+1)}>Next</button></div></>:null}
    </section>:null}</>:null}
    <details className="scan-history snapshot-history" open={!report||licensePage||directoryPage||recommendationsPage||report.audit.Scope!=='tenant'}><summary><h2>Audit history</h2><span className="history-count">{history.length} recent runs</span></summary>
      <div>{history.map(item=><a href={`/${item.auditScope?'audit-data':'reports'}/${encodeURIComponent(item.scanId)}${item.auditScope==='licensing'?'/licenses':''}`} key={item.scanId}><span>{date(item.createdAt)}</span><small>{item.purpose==='purview-verification'?'Purview DLP verification · ':''}{item.status}</small></a>)}</div>
    </details></>}
  </section></main>;
}
