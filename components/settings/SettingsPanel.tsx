'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Check,
  Cloud,
  Cpu,
  Database,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  LogOut,
  Moon,
  Palette,
  PlugZap,
  Search,
  Sun,
  ToggleLeft,
  ToggleRight,
  User,
} from 'lucide-react';
import LoginRequired from '@/components/auth/LoginRequired';
import ModelPicker from '@/components/shared/ModelPicker';
import { TEXT_MODEL_PRESETS } from '@/lib/client/model-presets';
import WeatherLocationSettings from './WeatherLocationSettings';
import PlatformNotificationSettings from './PlatformNotificationSettings';
import { auth, user as userApi } from '@/lib/client/api';
import {
  DEFAULT_BROWSER_MODEL_CONFIG,
  readBrowserModelConfigForScope,
  saveBrowserModelConfig,
  type BrowserModelConfig,
} from '@/lib/web/browser-model';
import {
  MODEL_CONTEXT_WINDOW_OPTIONS,
  modelTokenLimits,
  recommendedModelContextWindow,
} from '@/lib/core/model-limits.mjs';
import { cn } from '@/lib/client/utils';

const CONTEXT_WINDOW_LABELS: Record<number, string> = {
  32_768: '32K',
  65_536: '64K',
  131_072: '128K',
  200_000: '200K',
  262_144: '256K',
  1_048_576: '1M',
};

type AccountSnapshot = {
  name: string;
};

type ModelSnapshot = {
  customModelEnabled: boolean;
  apiBaseUrl: string;
  apiKey: string;
  modelName: string;
  modelContextWindow: number;
  imageModelEnabled: boolean;
  imageModelName: string;
  imageModelSize: string;
  imageModelProtocol: 'OPENAI_IMAGES' | 'OPENAI_CHAT';
  imageApiBaseUrl: string;
  imageApiKey: string;
  contextMessageLimit: number;
};

type SearchSnapshot = {
  tavilyApiKey: string;
};

type DeploymentInfo = {
  version: string;
  commit: string;
  branch: string;
  builtAt: string;
};

export default function SettingsPanel() {
  const router = useRouter();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [customModelEnabled, setCustomModelEnabled] = useState(false);
  const [apiBaseUrl, setApiBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [modelName, setModelName] = useState('');
  const [modelContextWindow, setModelContextWindow] = useState(131_072);
  const [imageModelEnabled, setImageModelEnabled] = useState(false);
  const [imageModelName, setImageModelName] = useState('');
  const [imageModelSize, setImageModelSize] = useState('1024x1024');
  const [imageModelProtocol, setImageModelProtocol] = useState<'OPENAI_IMAGES' | 'OPENAI_CHAT'>('OPENAI_IMAGES');
  const [imageApiBaseUrl, setImageApiBaseUrl] = useState('');
  const [imageApiKey, setImageApiKey] = useState('');
  const [contextMessageLimit, setContextMessageLimit] = useState(40);
  const [tavilyApiKey, setTavilyApiKey] = useState('');
  const [initialAccount, setInitialAccount] = useState<AccountSnapshot | null>(null);
  const [initialModel, setInitialModel] = useState<ModelSnapshot | null>(null);
  const [initialSearch, setInitialSearch] = useState<SearchSnapshot | null>(null);
  const [browserModelConfig, setBrowserModelConfig] = useState<BrowserModelConfig>({ ...DEFAULT_BROWSER_MODEL_CONFIG });
  const [initialBrowserModelConfig, setInitialBrowserModelConfig] = useState<BrowserModelConfig | null>(null);

  const [loading, setLoading] = useState(true);
  const [savingAccount, setSavingAccount] = useState(false);
  const [savingModel, setSavingModel] = useState(false);
  const [savingSearch, setSavingSearch] = useState(false);
  const [accountSaved, setAccountSaved] = useState(false);
  const [modelSaved, setModelSaved] = useState(false);
  const [browserModelSaved, setBrowserModelSaved] = useState(false);
  const [searchSaved, setSearchSaved] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [error, setError] = useState('');
  const [browserModelError, setBrowserModelError] = useState('');
  const [needsLogin, setNeedsLogin] = useState(false);
  const [deploymentInfo, setDeploymentInfo] = useState<DeploymentInfo | null>(null);
  const [versionLoading, setVersionLoading] = useState(true);

  const currentAccount = useMemo(
    () => ({
      name: name.trim(),
    }),
    [name]
  );
  const currentModel = useMemo(
    () => ({
      customModelEnabled,
      apiBaseUrl: apiBaseUrl.trim(),
      apiKey: apiKey.trim(),
      modelName: modelName.trim(),
      modelContextWindow,
      imageModelEnabled,
      imageModelName: imageModelName.trim(),
      imageModelSize,
      imageModelProtocol,
      imageApiBaseUrl: imageApiBaseUrl.trim(),
      imageApiKey: imageApiKey.trim(),
      contextMessageLimit,
    }),
    [apiBaseUrl, apiKey, contextMessageLimit, customModelEnabled, imageApiBaseUrl, imageApiKey, imageModelEnabled, imageModelName, imageModelProtocol, imageModelSize, modelContextWindow, modelName]
  );
  const hasAccountChanges = initialAccount ? JSON.stringify(currentAccount) !== JSON.stringify(initialAccount) : false;
  const hasModelChanges = initialModel ? JSON.stringify(currentModel) !== JSON.stringify(initialModel) : false;
  const hasBrowserModelChanges = initialBrowserModelConfig
    ? JSON.stringify(browserModelConfig) !== JSON.stringify(initialBrowserModelConfig)
    : false;
  const currentSearch = useMemo(() => ({ tavilyApiKey: tavilyApiKey.trim() }), [tavilyApiKey]);
  const hasSearchChanges = initialSearch ? JSON.stringify(currentSearch) !== JSON.stringify(initialSearch) : false;
  const canTestModel = Boolean(apiBaseUrl.trim() && apiKey.trim() && modelName.trim());
  const modelConfigIncomplete = customModelEnabled && !canTestModel;
  const effectiveImageBaseUrl = imageApiBaseUrl.trim() || apiBaseUrl.trim();
  const effectiveImageApiKey = imageApiKey.trim() || apiKey.trim();
  const imageModelConfigIncomplete = imageModelEnabled && !(effectiveImageBaseUrl && effectiveImageApiKey && imageModelName.trim());
  const tokenLimits = useMemo(
    () => modelTokenLimits(modelName, modelContextWindow),
    [modelContextWindow, modelName]
  );

  useEffect(() => {
    const storedBrowserModel = readBrowserModelConfigForScope('GLOBAL');
    setBrowserModelConfig(storedBrowserModel);
    setInitialBrowserModelConfig(storedBrowserModel);

    fetch('/api/version', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Version unavailable');
        return response.json() as Promise<DeploymentInfo>;
      })
      .then((info) => setDeploymentInfo(info))
      .catch(() => setDeploymentInfo(null))
      .finally(() => setVersionLoading(false));

    if (!localStorage.getItem('token')) {
      setNeedsLogin(true);
      setLoading(false);
      return;
    }

    auth
      .me()
      .then((result) => {
        const u = result.user;
        setName(u.name || '');
        setEmail(u.email || '');
        setCustomModelEnabled(Boolean(u.customModelEnabled));
        setApiBaseUrl(u.apiBaseUrl || '');
        setApiKey(u.apiKey || '');
        setModelName(u.modelName || '');
        const contextWindow = u.modelContextWindow || recommendedModelContextWindow();
        setModelContextWindow(contextWindow);
        setImageModelEnabled(Boolean(u.imageModelEnabled));
        setImageModelName(u.imageModelName || '');
        setImageModelSize(u.imageModelSize || '1024x1024');
        setImageModelProtocol(u.imageModelProtocol === 'OPENAI_CHAT' ? 'OPENAI_CHAT' : 'OPENAI_IMAGES');
        setImageApiBaseUrl(u.imageApiBaseUrl || '');
        setImageApiKey(u.imageApiKey || '');
        setTavilyApiKey(u.tavilyApiKey || '');
        setContextMessageLimit(u.contextMessageLimit || 40);
        setInitialAccount({ name: u.name || '' });
        setInitialModel({
          customModelEnabled: Boolean(u.customModelEnabled),
          apiBaseUrl: u.apiBaseUrl || '',
          apiKey: u.apiKey || '',
          modelName: u.modelName || '',
          modelContextWindow: contextWindow,
          imageModelEnabled: Boolean(u.imageModelEnabled),
          imageModelName: u.imageModelName || '',
          imageModelSize: u.imageModelSize || '1024x1024',
          imageModelProtocol: u.imageModelProtocol === 'OPENAI_CHAT' ? 'OPENAI_CHAT' : 'OPENAI_IMAGES',
          imageApiBaseUrl: u.imageApiBaseUrl || '',
          imageApiKey: u.imageApiKey || '',
          contextMessageLimit: u.contextMessageLimit || 40,
        });
        setInitialSearch({ tavilyApiKey: u.tavilyApiKey || '' });
      })
      .catch((err) => {
        if (err?.status === 401) {
          localStorage.removeItem('token');
          window.dispatchEvent(new Event('almaren-auth-change'));
          setNeedsLogin(true);
          return;
        }
        setError(err.message || '加载设置失败');
      })
      .finally(() => setLoading(false));
  }, []);

  const handleSaveAccount = async () => {
    if (!hasAccountChanges || savingAccount) return;

    setSavingAccount(true);
    setError('');
    setAccountSaved(false);

    try {
      await userApi.update({ name: currentAccount.name });
      setName(currentAccount.name);
      setInitialAccount(currentAccount);
      setAccountSaved(true);
      setTimeout(() => setAccountSaved(false), 2000);
    } catch (err: any) {
      setError(err.message || '保存失败');
    } finally {
      setSavingAccount(false);
    }
  };

  const handleSaveModel = async () => {
    if (!hasModelChanges || savingModel) return;

    setSavingModel(true);
    setError('');
    setModelSaved(false);

    try {
      await userApi.update({
        customModelEnabled: currentModel.customModelEnabled,
        apiBaseUrl: currentModel.apiBaseUrl || null,
        apiKey: currentModel.apiKey || null,
        modelName: currentModel.modelName || null,
        modelContextWindow: currentModel.modelContextWindow,
        imageModelEnabled: currentModel.imageModelEnabled,
        imageModelName: currentModel.imageModelName || null,
        imageModelSize: currentModel.imageModelSize,
        imageModelProtocol: currentModel.imageModelProtocol,
        imageApiBaseUrl: currentModel.imageApiBaseUrl || null,
        imageApiKey: currentModel.imageApiKey || null,
        contextMessageLimit: currentModel.contextMessageLimit,
      });
      setApiBaseUrl(currentModel.apiBaseUrl);
      setApiKey(currentModel.apiKey);
      setModelName(currentModel.modelName);
      setModelContextWindow(currentModel.modelContextWindow);
      setImageModelEnabled(currentModel.imageModelEnabled);
      setImageModelName(currentModel.imageModelName);
      setImageModelSize(currentModel.imageModelSize);
      setImageModelProtocol(currentModel.imageModelProtocol);
      setImageApiBaseUrl(currentModel.imageApiBaseUrl);
      setImageApiKey(currentModel.imageApiKey);
      setContextMessageLimit(currentModel.contextMessageLimit);
      setInitialModel(currentModel);
      setModelSaved(true);
      setTimeout(() => setModelSaved(false), 2000);
    } catch (err: any) {
      setError(err.message || '保存失败');
    } finally {
      setSavingModel(false);
    }
  };

  const handleSaveSearch = async () => {
    if (!hasSearchChanges || savingSearch) return;

    setSavingSearch(true);
    setError('');
    setSearchSaved(false);

    try {
      await userApi.update({ tavilyApiKey: currentSearch.tavilyApiKey || null });
      setTavilyApiKey(currentSearch.tavilyApiKey);
      setInitialSearch(currentSearch);
      setSearchSaved(true);
      setTimeout(() => setSearchSaved(false), 2000);
    } catch (err: any) {
      setError(err.message || '保存失败');
    } finally {
      setSavingSearch(false);
    }
  };

  const handleTestModel = async () => {
    if (!canTestModel || testing) return;

    setTesting(true);
    setTestResult(null);
    try {
      const result = await userApi.testModel({
        apiBaseUrl: apiBaseUrl.trim(),
        apiKey: apiKey.trim(),
        modelName: modelName.trim(),
      });
      setTestResult({ type: 'success', message: result.message || '连接成功' });
    } catch (err: any) {
      setTestResult({ type: 'error', message: err.message || '连接失败，请检查配置' });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveBrowserModel = () => {
    if (!hasBrowserModelChanges) return;

    setBrowserModelError('');
    setBrowserModelSaved(false);
    try {
      const normalized = saveBrowserModelConfig(browserModelConfig, 'GLOBAL');
      setBrowserModelConfig(normalized);
      setInitialBrowserModelConfig(normalized);
      setBrowserModelSaved(true);
      setTimeout(() => setBrowserModelSaved(false), 2000);
    } catch (err: any) {
      setBrowserModelError(err.message || '保存本地模型设置失败');
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('token');
    window.dispatchEvent(new Event('almaren-auth-change'));
    router.push('/login');
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center rounded-[28px] border border-black/[0.06] bg-white py-20 text-slate-400">
        <Loader2 className="animate-spin" size={24} />
      </div>
    );
  }

  if (needsLogin) {
    return (
      <LoginRequired
        title="登录后管理设置"
        description="账号资料、模型配置和隐私设置都需要保存到你的账号下。"
      />
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-2xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-600">{error}</div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-6">
          <section className="rounded-[28px] border border-black/[0.06] bg-white p-5 shadow-sm sm:p-6">
            <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-950 text-white">
                  <User size={18} />
                </div>
                <div>
                  <h2 className="text-xl font-black text-slate-950">账号资料</h2>
                  <p className="text-sm text-slate-500">昵称和登录状态。</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleSaveAccount}
                disabled={savingAccount || !hasAccountChanges}
                className={cn(
                  'inline-flex h-10 w-fit items-center justify-center gap-2 rounded-full px-4 text-sm font-black transition',
                  hasAccountChanges && !savingAccount
                    ? 'bg-slate-950 text-white shadow-sm hover:-translate-y-0.5'
                    : 'bg-slate-100 text-slate-400'
                )}
              >
                {savingAccount ? (
                  <Loader2 className="animate-spin" size={15} />
                ) : accountSaved ? (
                  <Check size={15} />
                ) : null}
                {savingAccount ? '保存中...' : hasAccountChanges ? '保存资料' : accountSaved ? '已保存' : '无需保存'}
              </button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-700">昵称</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="输入昵称"
                  className="h-12 w-full rounded-2xl border border-black/[0.08] bg-[#fbfaf7] px-4 text-sm font-medium text-slate-800 outline-none focus:border-slate-300 focus:ring-4 focus:ring-slate-200/70"
                />
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-700">邮箱</span>
                <input
                  value={email}
                  disabled
                  className="h-12 w-full rounded-2xl border border-black/[0.08] bg-slate-50 px-4 text-sm font-medium text-slate-400 outline-none"
                />
              </label>
            </div>
            <WeatherLocationSettings />
          </section>

          <section className="rounded-[28px] border border-black/[0.06] bg-white p-5 shadow-sm sm:p-6">
            <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-100 text-slate-700">
                  <Search size={18} />
                </div>
                <div>
                  <h2 className="text-xl font-black text-slate-950">联网搜索设置</h2>
                  <p className="text-sm text-slate-500">可选填 Tavily API Key；未配置时自动使用免费的 DuckDuckGo。</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleSaveSearch}
                disabled={savingSearch || !hasSearchChanges}
                className={cn(
                  'inline-flex h-10 w-fit items-center justify-center gap-2 rounded-full px-4 text-sm font-black transition',
                  hasSearchChanges && !savingSearch
                    ? 'bg-slate-950 text-white shadow-sm hover:-translate-y-0.5'
                    : 'bg-slate-100 text-slate-400'
                )}
              >
                {savingSearch ? (
                  <Loader2 className="animate-spin" size={15} />
                ) : searchSaved ? (
                  <Check size={15} />
                ) : null}
                {savingSearch ? '保存中...' : hasSearchChanges ? '保存搜索设置' : searchSaved ? '已保存' : '无需保存'}
              </button>
            </div>

            <label className="block">
              <span className="mb-2 block text-sm font-bold text-slate-700">Tavily API Key</span>
              <input
                value={tavilyApiKey}
                onChange={(e) => setTavilyApiKey(e.target.value)}
                placeholder="tvly-..."
                type="password"
                className="h-12 w-full rounded-2xl border border-black/[0.08] bg-[#fbfaf7] px-4 text-sm font-medium text-slate-800 outline-none focus:border-slate-300 focus:ring-4 focus:ring-slate-200/70"
              />
              <p className="mt-2 text-xs leading-5 text-slate-400">
                填写后使用你的 Tavily 额度；未填写时自动使用免费的 DuckDuckGo，无需 API Key。
              </p>
            </label>
          </section>

          <section className="rounded-[28px] border border-black/[0.06] bg-white p-5 shadow-sm sm:p-6">
            <div className="mb-5 flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-100 text-slate-700">
                <KeyRound size={18} />
              </div>
              <div>
                <h2 className="text-xl font-black text-slate-950">AI 模型设置</h2>
                <p className="text-sm text-slate-500">设置 Agent 单聊和小助手默认使用的模型。</p>
              </div>
            </div>

            <div className="mb-5 rounded-2xl border border-black/[0.06] bg-[#fbfaf7] p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="text-sm font-black text-slate-900">默认运行方式</div>
                  <p className="mt-1 text-xs leading-5 text-slate-500">本地模式仅保存在当前浏览器，其他设备仍使用线上模型。</p>
                </div>
                <div className="grid shrink-0 grid-cols-2 gap-1 rounded-lg bg-white p-1 shadow-sm ring-1 ring-black/[0.06]">
                  <button
                    type="button"
                    onClick={() => {
                      setBrowserModelConfig((config) => ({ ...config, source: 'ONLINE' }));
                      setBrowserModelError('');
                      setBrowserModelSaved(false);
                    }}
                    className={cn(
                      'flex h-9 items-center justify-center gap-2 rounded-md px-4 text-xs font-black transition',
                      browserModelConfig.source === 'ONLINE' ? 'bg-slate-950 text-white shadow-sm' : 'text-slate-500'
                    )}
                  >
                    <Cloud size={14} />
                    线上模型
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBrowserModelConfig((config) => ({ ...config, source: 'OLLAMA' }));
                      setBrowserModelError('');
                      setBrowserModelSaved(false);
                    }}
                    className={cn(
                      'flex h-9 items-center justify-center gap-2 rounded-md px-4 text-xs font-black transition',
                      browserModelConfig.source === 'OLLAMA' ? 'bg-slate-950 text-white shadow-sm' : 'text-slate-500'
                    )}
                  >
                    <Cpu size={14} />
                    本地 Ollama
                  </button>
                </div>
              </div>

              {browserModelConfig.source === 'OLLAMA' && (
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-2 block text-xs font-bold text-slate-600">Ollama Base URL</span>
                    <input
                      type="url"
                      value={browserModelConfig.baseUrl}
                      onChange={(event) => setBrowserModelConfig((config) => ({ ...config, baseUrl: event.target.value }))}
                      placeholder="http://localhost:11434/v1"
                      className="h-11 w-full rounded-xl border border-black/[0.08] bg-white px-3 text-sm font-medium text-slate-800 outline-none focus:border-slate-300"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-2 block text-xs font-bold text-slate-600">模型名称</span>
                    <input
                      value={browserModelConfig.model}
                      onChange={(event) => setBrowserModelConfig((config) => ({ ...config, model: event.target.value }))}
                      placeholder="例如 qwen3:8b"
                      className="h-11 w-full rounded-xl border border-black/[0.08] bg-white px-3 text-sm font-medium text-slate-800 outline-none focus:border-slate-300"
                    />
                  </label>
                  <label className="block sm:col-span-2">
                    <span className="mb-2 block text-xs font-bold text-slate-600">API Key（可选）</span>
                    <input
                      type="password"
                      value={browserModelConfig.apiKey}
                      onChange={(event) => setBrowserModelConfig((config) => ({ ...config, apiKey: event.target.value }))}
                      autoComplete="off"
                      className="h-11 w-full rounded-xl border border-black/[0.08] bg-white px-3 text-sm font-medium text-slate-800 outline-none focus:border-slate-300"
                    />
                  </label>
                </div>
              )}

              <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs font-semibold leading-5 text-slate-500">
                  {browserModelConfig.source === 'OLLAMA'
                    ? '启用后，此浏览器中的 Agent 和小助手默认直连 Ollama。'
                    : '线上模式使用下方的平台默认模型或你的在线 API。'}
                </p>
                <button
                  type="button"
                  onClick={handleSaveBrowserModel}
                  disabled={!hasBrowserModelChanges}
                  className={cn(
                    'inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-sm font-black transition',
                    hasBrowserModelChanges
                      ? 'bg-slate-950 text-white shadow-sm hover:-translate-y-0.5'
                      : 'bg-slate-100 text-slate-400'
                  )}
                >
                  {browserModelSaved && <Check size={15} />}
                  {hasBrowserModelChanges ? '保存运行方式' : browserModelSaved ? '已保存' : '无需保存'}
                </button>
              </div>
              {browserModelError && <p className="mt-3 text-xs font-semibold text-rose-600">{browserModelError}</p>}
            </div>

            <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex items-center gap-3">
                <div>
                  <h3 className="text-base font-black text-slate-900">线上模型服务</h3>
                  <p className="text-xs leading-5 text-slate-500">关闭自定义服务时使用平台默认模型。</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCustomModelEnabled((value) => !value)}
                className={cn(
                  'inline-flex w-fit items-center gap-2 rounded-full px-4 py-2 text-sm font-black transition',
                  customModelEnabled ? 'bg-slate-950 text-white shadow-sm' : 'bg-slate-100 text-slate-500'
                )}
              >
                {customModelEnabled ? <ToggleRight size={18} /> : <ToggleLeft size={18} />}
                {customModelEnabled ? '已启用我的模型' : '使用平台默认'}
              </button>
            </div>

            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-2 block text-sm font-bold text-slate-700">API Base URL</span>
                  <input
                    value={apiBaseUrl}
                    onChange={(e) => setApiBaseUrl(e.target.value)}
                    placeholder="https://api.example.com/v1"
                    className="h-12 w-full rounded-2xl border border-black/[0.08] bg-[#fbfaf7] px-4 text-sm font-medium text-slate-800 outline-none focus:border-slate-300 focus:ring-4 focus:ring-slate-200/70"
                  />
                </label>
                <label className="block">
                  <span className="mb-2 block text-sm font-bold text-slate-700">API Key</span>
                  <input
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="sk-..."
                    type="password"
                    className="h-12 w-full rounded-2xl border border-black/[0.08] bg-[#fbfaf7] px-4 text-sm font-medium text-slate-800 outline-none focus:border-slate-300 focus:ring-4 focus:ring-slate-200/70"
                  />
                </label>
              </div>

              <div className="grid items-start gap-4 sm:grid-cols-2">
                <ModelPicker
                  id="model-name"
                  value={modelName}
                  onChange={setModelName}
                  apiBaseUrl={apiBaseUrl}
                  apiKey={apiKey}
                  label="模型名称"
                  placeholder="例如 deepseek-chat、deepseek-reasoner、gpt-4o"
                  actionsAfterInput
                  disabled={!customModelEnabled}
                  quickPresets={TEXT_MODEL_PRESETS}
                />

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-3">
                    <label htmlFor="context-window" className="text-sm font-bold text-slate-700">
                      上下文窗口
                    </label>
                    <span className="text-xs text-slate-400">
                      约 {tokenLimits.compactionTriggerTokens.toLocaleString('en-US')} Token 压缩
                    </span>
                  </div>
                  <select
                    id="context-window"
                    value={modelContextWindow}
                    onChange={(event) => setModelContextWindow(Number(event.target.value))}
                    disabled={!customModelEnabled}
                    className="h-12 w-full rounded-2xl border border-black/[0.08] bg-[#fbfaf7] px-4 text-sm font-medium text-slate-800 outline-none focus:border-slate-300 focus:ring-4 focus:ring-slate-200/70 disabled:bg-slate-100 disabled:text-slate-400"
                  >
                    {MODEL_CONTEXT_WINDOW_OPTIONS.map((value: number) => (
                      <option key={value} value={value}>
                        {CONTEXT_WINDOW_LABELS[value]}（{value.toLocaleString('en-US')}）
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-400 leading-normal">
                    各对话将根据模型额度自动规划上下文预算，超限自动压缩历史。
                  </p>
                </div>
              </div>

              <div className="@container rounded-2xl border border-black/[0.06] bg-[#fbfaf7] p-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-slate-600 shadow-sm">
                      <ImageIcon size={16} />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-black text-slate-900">图片生成模型</div>
                      <p className="mt-1 text-xs leading-5 text-slate-500">用于获得授权的空间任务，可独立配置 Base URL 和 API Key（留空则复用上方对话模型）。</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setImageModelEnabled((value) => !value)}
                    title={imageModelEnabled ? '关闭图片生成模型' : '开启图片生成模型'}
                    className={cn(
                      'flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition',
                      imageModelEnabled ? 'bg-slate-950 text-white' : 'bg-white text-slate-400 shadow-sm'
                    )}
                  >
                    {imageModelEnabled ? <ToggleRight size={18} /> : <ToggleLeft size={18} />}
                  </button>
                </div>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-2 block text-xs font-bold text-slate-600">
                      图片模型 Base URL <span className="font-normal text-slate-400">（选填）</span>
                    </label>
                    <input
                      value={imageApiBaseUrl}
                      onChange={(e) => setImageApiBaseUrl(e.target.value)}
                      placeholder={apiBaseUrl.trim() ? `留空则使用：${apiBaseUrl.trim()}` : '留空则复用上方对话模型 Base URL'}
                      disabled={!imageModelEnabled}
                      className="h-11 w-full rounded-xl border border-black/[0.08] bg-white px-3 text-sm font-medium text-slate-800 outline-none disabled:bg-slate-100 disabled:text-slate-400 focus:border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="mb-2 block text-xs font-bold text-slate-600">
                      图片模型 API Key <span className="font-normal text-slate-400">（选填）</span>
                    </label>
                    <input
                      type="password"
                      value={imageApiKey}
                      onChange={(e) => setImageApiKey(e.target.value)}
                      placeholder={apiKey.trim() ? '留空则使用上方对话模型 API Key' : '留空则复用上方对话模型 API Key'}
                      disabled={!imageModelEnabled}
                      className="h-11 w-full rounded-xl border border-black/[0.08] bg-white px-3 text-sm font-medium text-slate-800 outline-none disabled:bg-slate-100 disabled:text-slate-400 focus:border-slate-300"
                    />
                  </div>
                </div>

                <div className="mt-4 grid items-start gap-4 @min-[24rem]:grid-cols-2 @min-[38rem]:grid-cols-[minmax(0,1fr)_180px_160px]">
                  <div className="min-w-0 @min-[24rem]:col-span-2 @min-[38rem]:col-span-1">
                    <ModelPicker
                      id="image-model-name"
                      value={imageModelName}
                      onChange={setImageModelName}
                      apiBaseUrl={effectiveImageBaseUrl}
                      apiKey={effectiveImageApiKey}
                      label="图片模型名称"
                      placeholder="例如 dall-e-3、flux-schnell、sdxl"
                      actionsAfterInput
                      disabled={!imageModelEnabled}
                      compact
                      quickPresets={[
                        { label: 'DALL-E 3', value: 'dall-e-3' },
                        { label: 'DALL-E 2', value: 'dall-e-2' },
                        { label: 'Flux Schnell', value: 'flux-schnell' },
                      ]}
                    />
                  </div>
                  <label className="block space-y-1.5">
                    <span className="block text-xs font-bold text-slate-600">接口协议</span>
                    <select
                      value={imageModelProtocol}
                      onChange={(event) => setImageModelProtocol(event.target.value as 'OPENAI_IMAGES' | 'OPENAI_CHAT')}
                      disabled={!imageModelEnabled}
                      className="h-11 w-full rounded-xl border border-black/[0.08] bg-white px-3 text-sm font-bold text-slate-700 outline-none disabled:bg-slate-100 disabled:text-slate-400"
                    >
                      <option value="OPENAI_IMAGES">Images 接口</option>
                      <option value="OPENAI_CHAT">Chat 图片输出</option>
                    </select>
                  </label>
                  <label className="block space-y-1.5">
                    <span className="block text-xs font-bold text-slate-600">默认尺寸</span>
                    <select
                      value={imageModelSize}
                      onChange={(event) => setImageModelSize(event.target.value)}
                      disabled={!imageModelEnabled}
                      className="h-11 w-full rounded-xl border border-black/[0.08] bg-white px-3 text-sm font-bold text-slate-700 outline-none disabled:bg-slate-100 disabled:text-slate-400"
                    >
                      <option value="1024x1024">方图 1024</option>
                      <option value="1536x1024">横图 3:2</option>
                      <option value="1024x1536">竖图 2:3</option>
                    </select>
                  </label>
                </div>
                {imageModelConfigIncomplete && (
                  <p className="mt-3 text-xs font-semibold text-amber-700">开启图片生成前，请填写 Base URL、API Key 和图片模型名称。</p>
                )}
                <p className="mt-3 text-xs leading-5 text-slate-400">
                  Gemini 图片模型通常选择 Chat 图片输出；Imagen、GPT Image 等 OpenAI 兼容模型通常选择 Images 接口。
                </p>
              </div>

              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-700">上下文消息数</span>
                <input
                  value={contextMessageLimit}
                  onChange={(e) => {
                    const value = Number(e.target.value);
                    setContextMessageLimit(Math.max(1, Math.min(80, Number.isFinite(value) ? Math.floor(value) : 1)));
                  }}
                  type="number"
                  min={1}
                  max={80}
                  className="h-12 w-full rounded-2xl border border-black/[0.08] bg-[#fbfaf7] px-4 text-sm font-medium text-slate-800 outline-none focus:border-slate-300 focus:ring-4 focus:ring-slate-200/70"
                />
                <p className="mt-2 text-xs leading-5 text-slate-400">
                  每次请求最多带入最近 {contextMessageLimit} 条历史消息，最大 80 条。
                </p>
              </label>

              {modelConfigIncomplete && (
                <div className="rounded-2xl bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-700">
                  自定义模型已开启，但 Base URL、API Key、模型名称还没有填完整。
                </div>
              )}

              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs leading-5 text-slate-400">
                  关闭时使用平台默认模型。开启后，聊天会在三项配置完整时使用你的模型。
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleTestModel}
                    disabled={!canTestModel || testing}
                    className={cn(
                      'inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-sm font-black transition',
                      canTestModel && !testing
                        ? 'bg-white text-slate-800 shadow-sm ring-1 ring-black/[0.08] hover:-translate-y-0.5'
                        : 'bg-slate-100 text-slate-400'
                    )}
                  >
                    {testing ? <Loader2 className="animate-spin" size={15} /> : <PlugZap size={15} />}
                    测试连接
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveModel}
                    disabled={savingModel || !hasModelChanges}
                    className={cn(
                      'inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-sm font-black transition',
                      hasModelChanges && !savingModel
                        ? 'bg-slate-950 text-white shadow-sm hover:-translate-y-0.5'
                        : 'bg-slate-100 text-slate-400'
                    )}
                  >
                    {savingModel ? (
                      <Loader2 className="animate-spin" size={15} />
                    ) : modelSaved ? (
                      <Check size={15} />
                    ) : null}
                    {savingModel ? '保存中...' : hasModelChanges ? '保存模型' : modelSaved ? '已保存' : '无需保存'}
                  </button>
                </div>
              </div>

              {testResult && (
                <div
                  className={cn(
                    'rounded-2xl px-4 py-3 text-sm font-semibold',
                    testResult.type === 'success' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'
                  )}
                >
                  {testResult.message}
                </div>
              )}
            </div>
          </section>

        </div>

        <aside className="space-y-6">
          <section className="rounded-[28px] border border-black/[0.06] bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-100 text-slate-700">
                <Palette size={18} />
              </div>
              <div>
                <h2 className="text-lg font-black text-slate-950">界面偏好</h2>
                <p className="text-sm text-slate-500">视觉和提醒方式。</p>
              </div>
            </div>
            <div className="flex w-full items-center justify-between gap-3 rounded-2xl bg-[#fbfaf7] p-4 text-left border border-black/[0.04]">
              <div className="flex items-center gap-3">
                <Sun size={18} className="text-amber-500" />
                <div>
                  <div className="text-sm font-black text-slate-950">温暖浅色主题 (标准)</div>
                  <div className="text-xs text-slate-500">经典象牙白基调，全站视觉统一</div>
                </div>
              </div>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-700 border border-amber-500/20">
                生效中
              </span>
            </div>
          </section>

          <PlatformNotificationSettings />

          <section className="rounded-[28px] border border-black/[0.06] bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-100 text-slate-700">
                <Database size={18} />
              </div>
              <div>
                <h2 className="text-lg font-black text-slate-950">数据与隐私</h2>
                <p className="text-sm text-slate-500">会话、缓存和账号数据。</p>
              </div>
            </div>
            <button className="w-full rounded-2xl bg-[#fbfaf7] p-4 text-left">
              <div className="text-sm font-black text-slate-950">导出聊天记录</div>
              <div className="mt-1 text-xs text-slate-500">后续支持 Markdown / JSON 导出。</div>
            </button>
            <div className="mt-4 flex items-center justify-between gap-4 border-t border-black/[0.06] pt-4">
              <div className="min-w-0">
                <div className="text-sm font-black text-slate-950">当前版本</div>
                <div className="mt-1 truncate text-xs text-slate-500">
                  {deploymentInfo
                    ? `${new Date(deploymentInfo.builtAt).toLocaleString('zh-CN')}`
                    : '当前构建未记录版本信息'}
                </div>
              </div>
              <code
                className="shrink-0 rounded-md bg-slate-100 px-2 py-1 text-xs font-bold text-slate-700"
                title={deploymentInfo?.commit}
              >
                {versionLoading ? '读取中...' : deploymentInfo?.version || (process.env.NODE_ENV === 'development' ? '本地开发' : '暂不可用')}
              </code>
            </div>
          </section>

          <button
            onClick={handleLogout}
            className="flex w-full items-center justify-center gap-2 rounded-full border border-rose-100 bg-rose-50 px-5 py-3 text-sm font-black text-rose-600 transition hover:bg-rose-100"
          >
            <LogOut size={17} />
            退出登录
          </button>
        </aside>
      </div>
    </div>
  );
}
