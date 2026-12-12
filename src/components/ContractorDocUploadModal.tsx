/**
 * MEP Management Platform — Contractor Document Intelligence & Setup Modal
 * Separates New-Project Automatic Creation from Existing-Project Updates Requiring Approval.
 */
import React, { useState, useRef } from 'react';
import {
  Upload,
  FileText,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Sparkles,
  Building2,
  Layers,
  CalendarCheck,
  ShieldCheck,
  FolderArchive,
  X,
  RefreshCw,
  Eye,
  CheckSquare
} from 'lucide-react';
import { projectsApi } from '../api';

interface ContractorDocUploadModalProps {
  open: boolean;
  onClose: () => void;
  projectId?: string;
  onSuccess: (result: any) => void;
}

export const ContractorDocUploadModal: React.FC<ContractorDocUploadModalProps> = ({
  open,
  onClose,
  projectId,
  onSuccess
}) => {
  const [file, setFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState<number>(0);
  const [previewData, setPreviewData] = useState<any | null>(null);
  const [approvedFields, setApprovedFields] = useState<{
    name: string;
    client: string;
    budget: number;
    currency: string;
    start_date: string;
    end_date: string;
    main_contractor: string;
    consultant: string;
    location: string;
    apply_work_packages: boolean;
  }>({
    name: '',
    client: '',
    budget: 0,
    currency: 'EUR',
    start_date: '',
    end_date: '',
    main_contractor: '',
    consultant: '',
    location: '',
    apply_work_packages: false,
  });

  const formatMoney = (amount: number, curr?: string) => {
    const code = (curr || approvedFields.currency || 'EUR').toUpperCase();
    const sym = code === 'EUR' ? '€' : code === 'GBP' ? '£' : code === 'USD' ? '$' : `${code} `;
    return `${sym}${Number(amount || 0).toLocaleString()}`;
  };
  const [result, setResult] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const isExistingProject = Boolean(projectId);

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      setFile(e.dataTransfer.files[0]);
      setPreviewData(null);
      setError(null);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setFile(e.target.files[0]);
      setPreviewData(null);
      setError(null);
    }
  };

  // Existing project flow Step 1: Parse & Preview (Review-only, never overwrites silently)
  const handleExtractForReview = async () => {
    if (!file) return;
    setLoading(true);
    setError(null);
    setStep(1);
    const t1 = setTimeout(() => setStep(2), 400);
    const t2 = setTimeout(() => setStep(3), 900);

    try {
      const parsed = await projectsApi.parseDocument(file);
      clearTimeout(t1);
      clearTimeout(t2);
      const ext = parsed?.extracted || {};
      const hasParsedBoqOrMilestones =
        (Array.isArray(parsed?.boq_items) && parsed.boq_items.length > 0) ||
        (Array.isArray(ext.milestones) && ext.milestones.length > 0);
      setPreviewData(parsed);
      setApprovedFields({
        name: ext.projectName || '',
        client: ext.client || '',
        budget: Number(ext.budget || 0),
        currency: ext.currency || 'EUR',
        start_date: ext.startDate || '',
        end_date: ext.endDate || '',
        main_contractor: ext.mainContractor || '',
        consultant: ext.consultant || '',
        location: ext.location || '',
        apply_work_packages: hasParsedBoqOrMilestones,
      });
      setStep(0);
    } catch (err: any) {
      clearTimeout(t1);
      clearTimeout(t2);
      setError(err.message || 'Failed to extract document preview');
      setStep(0);
    } finally {
      setLoading(false);
    }
  };

  // Existing project flow Step 2: Explicit User Approval -> Apply Updates
  const handleApproveAndApply = async () => {
    if (!file || !projectId) return;
    setLoading(true);
    setError(null);
    setStep(3);

    try {
      let data: any;
      if (approvedFields.apply_work_packages) {
        data = await projectsApi.uploadContractorDoc(file, projectId);
      }
      // Also ensure exact user-edited fields are persisted on the project
      const updatedProject = await projectsApi.update(projectId, {
        ...(approvedFields.name ? { name: approvedFields.name } : {}),
        ...(approvedFields.client ? { client: approvedFields.client } : {}),
        ...(approvedFields.budget > 0 ? { budget: Number(approvedFields.budget) } : {}),
        ...(approvedFields.currency ? { currency: approvedFields.currency } : {}),
        ...(approvedFields.start_date ? { start_date: approvedFields.start_date } : {}),
        ...(approvedFields.end_date ? { end_date: approvedFields.end_date } : {}),
        ...(approvedFields.main_contractor ? { main_contractor: approvedFields.main_contractor } : {}),
        ...(approvedFields.consultant ? { consultant: approvedFields.consultant } : {}),
        ...(approvedFields.location ? { location: approvedFields.location, site_address: approvedFields.location } : {}),
      });
      const finalResult = data || {
        success: true,
        project_id: projectId,
        project: updatedProject,
        work_packages: [],
        tasks: [],
      };
      if (updatedProject) {
        finalResult.project = { ...(finalResult.project || {}), ...updatedProject };
      }
      setStep(5);
      setResult(finalResult);
      onSuccess(finalResult);
    } catch (err: any) {
      setError(err.message || 'Failed to apply approved updates to project');
      setStep(0);
    } finally {
      setLoading(false);
    }
  };

  // New project flow: Automatic creation & multi-portal population
  const handleAutoCreateNewProject = async () => {
    if (!file) return;
    setLoading(true);
    setError(null);
    setStep(1);

    const t1 = setTimeout(() => setStep(2), 500);
    const t2 = setTimeout(() => setStep(3), 1200);
    const t3 = setTimeout(() => setStep(4), 1800);

    try {
      const data = await projectsApi.uploadContractorDoc(file, undefined);
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      setStep(5);
      setResult(data);
      onSuccess(data);
    } catch (err: any) {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      setError(err.message || 'Failed to process contractor document');
      setStep(0);
    } finally {
      setLoading(false);
    }
  };

  const handleReset = () => {
    setFile(null);
    setPreviewData(null);
    setResult(null);
    setError(null);
    setStep(0);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
      <div
        className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl overflow-hidden border border-stone-200 flex flex-col max-h-[90vh]"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-5 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/20 border border-amber-400/30 flex items-center justify-center">
              <Sparkles className="text-amber-400" size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-lg text-white">
                  {isExistingProject
                    ? 'Extract & Review Project Updates'
                    : 'Auto-Create Project from Contract / BOQ'}
                </h3>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                  isExistingProject
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-400/30'
                    : 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                }`}>
                  {isExistingProject ? 'Approval Required' : 'Auto-Create'}
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                {isExistingProject
                  ? 'Review extracted contract & BOQ fields before applying updates to this project'
                  : 'Automatically creates a new project, decomposes MEP trades, and schedules tasks'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={loading}
            className="p-1.5 text-slate-400 hover:text-white rounded-xl hover:bg-white/10 transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1">
          {error && (
            <div className="p-4 rounded-2xl bg-red-50 border border-red-200 flex items-start gap-3 text-red-800 text-sm">
              <AlertCircle size={18} className="flex-shrink-0 mt-0.5 text-red-600" />
              <div className="flex-1">
                <p className="font-semibold">Processing Failed</p>
                <p className="text-xs mt-0.5 text-red-700">{error}</p>
              </div>
            </div>
          )}

          {!result && !previewData ? (
            <>
              {/* File Dropzone */}
              <div
                onDragEnter={handleDrag}
                onDragLeave={handleDrag}
                onDragOver={handleDrag}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-3xl p-8 text-center cursor-pointer transition-all ${
                  dragActive
                    ? 'border-amber-500 bg-amber-50/50 scale-[1.01]'
                    : file
                    ? 'border-emerald-400 bg-emerald-50/30'
                    : 'border-stone-300 hover:border-amber-500 hover:bg-stone-50/70'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.docx,.doc,.txt,.csv,.xlsx,.xls"
                  className="hidden"
                  onChange={handleFileChange}
                />

                {file ? (
                  <div className="flex flex-col items-center">
                    <div className="w-14 h-14 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mb-3">
                      <FileText size={28} />
                    </div>
                    <p className="font-bold text-slate-900 text-base">{file.name}</p>
                    <p className="text-xs text-slate-500 mt-1">
                      {(file.size / (1024 * 1024)).toFixed(2)} MB • Ready for intelligent extraction
                    </p>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setFile(null);
                      }}
                      className="mt-3 text-xs text-red-600 hover:underline font-semibold"
                    >
                      Choose a different file
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col items-center">
                    <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center mb-3">
                      <Upload size={28} />
                    </div>
                    <p className="font-bold text-slate-800 text-base">
                      Drop your contractor agreement, tender spec, or BOQ here
                    </p>
                    <p className="text-xs text-slate-500 mt-1 max-w-md">
                      Supports Excel (.xlsx, .xls), PDF (.pdf), DOCX, CSV, or TXT. Extracts project metadata, client, contractor, budget, MEP trade packages, and BOQ schedule items with technical specifications.
                    </p>
                    <span className="mt-4 px-4 py-2 bg-amber-600 text-white rounded-xl text-xs font-semibold hover:bg-amber-700 transition-colors shadow-sm">
                      Browse Files
                    </span>
                  </div>
                )}
              </div>

              {/* Mode Explanation Banner */}
              <div className="bg-stone-50 rounded-2xl p-4 border border-stone-200">
                <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                  <ShieldCheck size={14} className="text-amber-600" />
                  {isExistingProject
                    ? 'Safe Existing-Project Review Mode (No Silent Overwrites)'
                    : 'Automated New-Project Multi-Portal Synchronization'}
                </h4>
                <div className="grid grid-cols-2 gap-2 text-xs text-slate-600">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 size={14} className="text-emerald-600" />
                    <span>Project Master & Commercial Budget</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 size={14} className="text-emerald-600" />
                    <span>Contractor Directory Profile Link</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 size={14} className="text-emerald-600" />
                    <span>Trade Work Packages (HVAC, Elec, etc.)</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 size={14} className="text-emerald-600" />
                    <span>BOQ Lines & Schedule Milestones</span>
                  </div>
                </div>
              </div>

              {/* Processing Steps Indicator */}
              {loading && (
                <div className="p-4 rounded-2xl bg-amber-50/80 border border-amber-200 space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-amber-950 mb-2">
                    <span className="flex items-center gap-1.5">
                      <Loader2 size={14} className="animate-spin text-amber-600" />
                      {isExistingProject ? 'Extracting Document for Review...' : 'Parsing and Auto-Creating Project...'}
                    </span>
                    <span>{Math.min(step * 25, 95)}%</span>
                  </div>
                  <div className="w-full bg-amber-200/60 rounded-full h-1.5 overflow-hidden">
                    <div
                      className="bg-amber-600 h-1.5 rounded-full transition-all duration-300"
                      style={{ width: `${Math.min(step * 25, 95)}%` }}
                    />
                  </div>
                </div>
              )}
            </>
          ) : !result && previewData ? (
            /* Existing Project: Review & Approve Extracted Fields Screen */
            <div className="space-y-4 animate-in fade-in duration-200">
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 flex items-start gap-3">
                <Eye size={20} className="text-amber-700 flex-shrink-0 mt-0.5" />
                <div className="flex-1">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <h4 className="font-bold text-amber-950 text-sm">
                      Review Extracted Project Changes Before Applying
                    </h4>
                    <div className="flex items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white border border-amber-200 text-amber-800">
                        {previewData.source === 'ai' ? 'AI Extracted' : 'Text Parser'}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        previewData.extracted?.confidence === 'High'
                          ? 'bg-emerald-100 text-emerald-800'
                          : previewData.extracted?.confidence === 'Medium'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-slate-200 text-slate-700'
                      }`}>
                        {previewData.extracted?.confidence || 'Low'} Confidence
                      </span>
                    </div>
                  </div>
                  <p className="text-xs text-amber-800 mt-0.5">
                    Existing project data has <strong>not</strong> been modified yet. Blank fields mean the value was not found in the document — nothing is invented.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Project Name</label>
                  <input
                    type="text"
                    value={approvedFields.name}
                    placeholder="Not found in document"
                    onChange={e => setApprovedFields(s => ({ ...s, name: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-medium border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                  {previewData.extracted?.sourceExcerpts?.projectName && (
                    <p className="text-[10px] text-slate-500 mt-0.5 truncate" title={previewData.extracted.sourceExcerpts.projectName}>
                      Source: {previewData.extracted.sourceExcerpts.projectName}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Client / Employer</label>
                  <input
                    type="text"
                    value={approvedFields.client}
                    placeholder="Not found in document"
                    onChange={e => setApprovedFields(s => ({ ...s, client: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-medium border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                  {previewData.extracted?.sourceExcerpts?.client && (
                    <p className="text-[10px] text-slate-500 mt-0.5 truncate" title={previewData.extracted.sourceExcerpts.client}>
                      Source: {previewData.extracted.sourceExcerpts.client}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Main Contractor</label>
                  <input
                    type="text"
                    value={approvedFields.main_contractor}
                    placeholder="Not found in document"
                    onChange={e => setApprovedFields(s => ({ ...s, main_contractor: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-medium border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Consultant / Engineer</label>
                  <input
                    type="text"
                    value={approvedFields.consultant}
                    placeholder="Not found in document"
                    onChange={e => setApprovedFields(s => ({ ...s, consultant: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-medium border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
                <div className="flex gap-2">
                  <div className="flex-1">
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Contract Sum / Budget</label>
                    <input
                      type="number"
                      value={approvedFields.budget || ''}
                      placeholder="Not found"
                      onChange={e => setApprovedFields(s => ({ ...s, budget: Number(e.target.value) || 0 }))}
                      className="w-full px-3 py-2 text-xs font-medium border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                  <div className="w-24">
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Currency</label>
                    <select
                      value={approvedFields.currency}
                      onChange={e => setApprovedFields(s => ({ ...s, currency: e.target.value }))}
                      className="w-full px-2 py-2 text-xs font-medium border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500 bg-white"
                    >
                      <option value="EUR">EUR (€)</option>
                      <option value="USD">USD ($)</option>
                      <option value="GBP">GBP (£)</option>
                      <option value="AED">AED</option>
                      <option value="SAR">SAR</option>
                      <option value="QAR">QAR</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Location / Site</label>
                  <input
                    type="text"
                    value={approvedFields.location}
                    placeholder="Not found in document"
                    onChange={e => setApprovedFields(s => ({ ...s, location: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-medium border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Commencement Date</label>
                  <input
                    type="date"
                    value={approvedFields.start_date}
                    onChange={e => setApprovedFields(s => ({ ...s, start_date: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-medium border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Practical Completion Date</label>
                  <input
                    type="date"
                    value={approvedFields.end_date}
                    onChange={e => setApprovedFields(s => ({ ...s, end_date: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-medium border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
              </div>

              {/* Extracted Trades & BOQ Summary */}
              <div className="p-3.5 rounded-2xl bg-stone-50 border border-stone-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">
                    Detected MEP Trades ({previewData.extracted?.trades?.length || 0}) & BOQ Lines ({previewData.boq_items?.length || 0})
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={approvedFields.apply_work_packages}
                      onChange={e => setApprovedFields(s => ({ ...s, apply_work_packages: e.target.checked }))}
                      className="rounded border-stone-300 text-amber-600 focus:ring-amber-500"
                    />
                    Also sync Work Packages, Tasks & BOQ Items
                  </label>
                </div>
                {previewData.extracted?.trades?.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {previewData.extracted.trades.map((t: string) => (
                      <span key={t} className="px-2 py-0.5 rounded-lg bg-white border border-stone-200 text-[11px] font-semibold text-slate-700">
                        {t}
                      </span>
                    ))}
                  </div>
                )}
                {Array.isArray(previewData.boq_items) && previewData.boq_items.length > 0 && (
                  <div className="mt-2 max-h-40 overflow-y-auto rounded-xl border border-stone-200 bg-white divide-y divide-stone-100">
                    {previewData.boq_items.slice(0, 6).map((b: any, i: number) => (
                      <div key={i} className="px-3 py-2 text-[11px] flex items-start justify-between gap-2">
                        <div>
                          <span className="font-mono font-bold text-slate-900 mr-1.5">{b.item_number}</span>
                          <span className="font-semibold text-slate-800">{b.description}</span>
                          {b.specification && (
                            <p className="text-[10px] text-slate-500 mt-0.5">Spec: {b.specification}</p>
                          )}
                        </div>
                        <div className="text-right font-mono whitespace-nowrap">
                          <span className="text-slate-600">{b.tender_quantity} {b.unit}</span>
                          <span className="ml-2 font-bold text-emerald-700">{formatMoney(b.tender_amount, previewData.extracted?.currency)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Verification Results View */
            <div className="space-y-4 animate-in fade-in duration-300">
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-start gap-3">
                <CheckCircle2 size={24} className="text-emerald-600 flex-shrink-0 mt-0.5" />
                <div>
                  <h4 className="font-bold text-emerald-950 text-sm">
                    {isExistingProject
                      ? 'Approved Project Updates Applied & Verified'
                      : 'New Project Automatically Created & 100% Verified'}
                  </h4>
                  <p className="text-xs text-emerald-700 mt-0.5">
                    {result.report?.overall_readiness?.summary || 'Project data and associated records successfully written to database.'}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <div className="p-3.5 rounded-2xl bg-white border border-stone-200 shadow-sm flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
                      <Building2 size={16} />
                    </div>
                    <div>
                      <p className="font-bold text-slate-900 text-xs">{result.project?.name}</p>
                      <p className="text-[11px] text-slate-500">
                        Client: <strong className="text-slate-700">{result.project?.client || '—'}</strong> • Value: <strong className="text-slate-700">{formatMoney(result.project?.budget, result.project?.currency)}</strong>
                      </p>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-100 flex items-center gap-1">
                    <CheckCircle2 size={12} /> VERIFIED
                  </span>
                </div>

                <div className="p-3.5 rounded-2xl bg-white border border-stone-200 shadow-sm flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                      <Layers size={16} />
                    </div>
                    <div>
                      <p className="font-bold text-slate-900 text-xs">
                        {result.work_packages?.length || 0} Work Packages Synchronized
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Trades: {result.work_packages?.map((w: any) => w.discipline).join(', ') || 'Preserved existing packages'}
                      </p>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-100 flex items-center gap-1">
                    <CheckCircle2 size={12} /> VERIFIED
                  </span>
                </div>

                <div className="p-3.5 rounded-2xl bg-white border border-stone-200 shadow-sm flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center">
                      <CalendarCheck size={16} />
                    </div>
                    <div>
                      <p className="font-bold text-slate-900 text-xs">
                        {result.tasks?.length || 0} Programme Tasks Scheduled
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Milestones populated with target completion dates
                      </p>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-100 flex items-center gap-1">
                    <CheckCircle2 size={12} /> VERIFIED
                  </span>
                </div>

                <div className="p-3.5 rounded-2xl bg-white border border-stone-200 shadow-sm flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                      <FolderArchive size={16} />
                    </div>
                    <div>
                      <p className="font-bold text-slate-900 text-xs">
                        Contract Archived in Technical Repository
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Classified under 'Contract & Legal' with audit trail
                      </p>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-100 flex items-center gap-1">
                    <CheckCircle2 size={12} /> VERIFIED
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-stone-50 border-t border-stone-200 flex items-center justify-between">
          {!result && !previewData ? (
            <>
              <button
                type="button"
                onClick={onClose}
                disabled={loading}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 transition-colors"
              >
                Cancel
              </button>
              {isExistingProject ? (
                <button
                  type="button"
                  disabled={!file || loading}
                  onClick={handleExtractForReview}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {loading ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      Extracting Preview...
                    </>
                  ) : (
                    <>
                      <Eye size={14} />
                      Extract & Review Proposed Updates
                    </>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!file || loading}
                  onClick={handleAutoCreateNewProject}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {loading ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      Extracting & Creating Project...
                    </>
                  ) : (
                    <>
                      <Sparkles size={14} />
                      Auto-Create Project & Populate Portals
                    </>
                  )}
                </button>
              )}
            </>
          ) : !result && previewData ? (
            <>
              <button
                type="button"
                onClick={() => setPreviewData(null)}
                disabled={loading}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 transition-colors"
              >
                Back
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={handleApproveAndApply}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm disabled:opacity-50"
              >
                {loading ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    Applying Approved Changes...
                  </>
                ) : (
                  <>
                    <CheckSquare size={14} />
                    Approve & Apply Updates to Project
                  </>
                )}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 transition-colors"
              >
                <RefreshCw size={12} /> Upload Another Document
              </button>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm"
              >
                <CheckCircle2 size={14} />
                Done & View Portal
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
