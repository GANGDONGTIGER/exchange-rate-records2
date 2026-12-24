// src/App.tsx
import { useState, useEffect, useMemo, Fragment, lazy, Suspense } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import './App.css';

// ✅ [추가] 파이어베이스 라이브러리와 열쇠(db) 가져오기
import { collection, getDocs, addDoc, updateDoc, deleteDoc, doc, query, orderBy } from 'firebase/firestore';
import { db } from './firebase';

const MonthlyChart = lazy(() => import('./components/MonthlyChart'));
import LimitStatus from './components/LimitStatus';
import Calculator from './components/Calculator';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import HoldingsStatus from './components/HoldingsStatus';


// --- 타입 정의 ---
interface RecordData {
  id: string;
  trader: string;
  type: 'buy' | 'sell';
  timestamp: string;
  target_currency: string;
  foreign_amount: number;
  exchange_rate: number;
  base_amount: number;
  linked_buy_id?: string | null;
  pl?: number; 
  fee?: number; // ✅ [추가] 파이어베이스용 수수료 속성
  isLimitIncluded?: boolean; // ✅ 추가 (기존 데이터와의 호환성을 위해 선택적 필드)
}

interface AnalyticsData {
  totalPL: number;
  currentMonthPL: number;
  todayPL: number;  //오늘 하루 손익합계
  monthlyPL: Record<string, number>;
  holdings: Record<string, number>;
  avgBuyPrices: Record<string, number>;
  limitUsage: {
    daily: { SW: number; HR: number };
    monthly: { SW: number; HR: number };
  };
  soldBuyIds: string[];
}

interface FormDataState {
  id: string | null;
  trader: string;
  type: 'buy' | 'sell' | ''; // 사용자가 빈 값도 허용하도록 수정했던 부분 유지
  currency: string;
  date: string;
  foreignAmount: string;
  exchangeRate: string;
  baseAmount: string;
  linkedBuyId: string;
  fee: string;
  isLimitIncluded: boolean;
}

// ✅ [추가] 구글 서버가 하던 '통계 연산'을 내 기기에서 빛의 속도로 처리하는 함수
const calculateAnalytics = (records: RecordData[]): AnalyticsData => {
  let totalPL = 0;
  let currentMonthPL = 0;
  let todayPL = 0; // ✅ 오늘 하루 손익합계 변수 추가
  const monthlyPL: Record<string, number> = {};
  const holdings: Record<string, number> = {};
  const buyStats: Record<string, { amt: number; cost: number }> = {};
  const soldBuyIds: string[] = [];
  const limitUsage = { daily: { SW: 0, HR: 0 }, monthly: { SW: 0, HR: 0 } };

  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const currentDay = `${year}-${month}-${day}`;
  const currentYearMonth = `${year}-${month}`;


  const buyRecordMap = new Map(records.filter(r => r.type === 'buy').map(r => [r.id, r]));

  // 실현 손익 및 매도된 매수 건 추적
  records.filter(r => r.type === 'sell' && r.linked_buy_id).forEach(sellRecord => {
    if (sellRecord.linked_buy_id) {
      soldBuyIds.push(sellRecord.linked_buy_id);
      const originalBuy = buyRecordMap.get(sellRecord.linked_buy_id);
      if (originalBuy) {
        const profit = sellRecord.base_amount - originalBuy.base_amount;
        totalPL += profit;

        const sellMonth = sellRecord.timestamp.substring(0, 7);
        const sellDay = sellRecord.timestamp.substring(0, 10);

        monthlyPL[sellMonth] = (monthlyPL[sellMonth] || 0) + profit;
        if (sellMonth === currentYearMonth) currentMonthPL += profit;
        if (sellDay === currentDay) todayPL += profit; // ✅ 오늘 날짜와 일치하면 오늘 손익에 더하기
      }
    }
  });

  // 보유 외화 및 평단가 계산
  const unsoldBuys = records.filter(r => r.type === 'buy' && !soldBuyIds.includes(r.id));
  unsoldBuys.forEach(r => {
    const curr = r.target_currency;
    holdings[curr] = (holdings[curr] || 0) + r.foreign_amount;
    if (!buyStats[curr]) buyStats[curr] = { amt: 0, cost: 0 };
    buyStats[curr].amt += r.foreign_amount;
    buyStats[curr].cost += r.base_amount;
  });

  const avgBuyPrices: Record<string, number> = {};
  for (const curr in buyStats) {
    let avg = buyStats[curr].cost / buyStats[curr].amt;
    if (curr === 'JPY') avg *= 100;
    avgBuyPrices[curr] = avg;
  }

  return { totalPL, currentMonthPL, todayPL, monthlyPL, holdings, avgBuyPrices, limitUsage, soldBuyIds };
};



const navItems = [
  ['홈','M3 10L12 3L21 10V21H15V14H9V21H3Z'],
  ['자산','M12 3A9 9 0 1 0 21 12H12ZM15 2V9H22A9 9 0 0 0 15 2Z'],
  ['내역','M4 4H20V21H4ZM8 9H16M8 15H14'],
  ['분석','M4 20V13M12 20V4M20 20V9'],
  ['더보기','M3 6H21M3 12H21M3 18H21']
] as const
type Screen = typeof navItems[number][0] | '거래 기록' | '환전 한도' | '환율 계산기'
const won = (value: number) => Math.round(value).toLocaleString('ko-KR') + '원'
const signed = (value: number) => (value > 0 ? '+' : '') + won(value)
const signs: Record<string,string> = {USD:'$', JPY:'¥', EUR:'€', BTC:'₿', 주식:'주', CAD:'C$', AUD:'A$', NZD:'NZ', HKD:'HK', SGD:'S$'}

function App({defaultTrader, logout}: {defaultTrader: 'SW'|'HR', logout:()=>void}) {
  const [screen, setScreen] = useState<Screen>('홈')
  function go(next: Screen) {
    if (screen === '거래 기록' && next !== screen && formData.id) setFormData(freshForm())
    setScreen(next)
    window.scrollTo(0,0)
  }
  const [allRecords, setAllRecords] = useState<RecordData[]>([]); 
  const [analytics, setAnalytics] = useState<AnalyticsData>({
    totalPL: 0, 
    currentMonthPL: 0,
    todayPL: 0,
    monthlyPL: {}, 
    holdings: {}, 
    avgBuyPrices: {},
    limitUsage: { daily: { SW: 0, HR: 0 }, monthly: { SW: 0, HR: 0 } }, 
    soldBuyIds: []
  });
  
  const [loading, setLoading] = useState<boolean>(false);
  const [pageNumber, setCurrentPage] = useState(1)
  const [filterTrader, setFilterTrader] = useState<string>('all');

// ✅ [추가] 영국 시간이 아닌, 내 기기의 '정확한 로컬(한국) 날짜'를 뽑아내는 함수
  const getLocalDateString = () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const freshForm = (): FormDataState => ({
    id: null,
    trader: defaultTrader,
    type: 'buy',
    currency: 'USD',
    // ❌ 기존: new Date().toISOString().substring(0, 10),
    date: getLocalDateString(), // ✅ [적용] 오늘 날짜를 정확하게 삽입!
    foreignAmount: '',
    exchangeRate: '',
    baseAmount: '',
    linkedBuyId: '',
    fee: '', 
    isLimitIncluded: true
  });

  const [formData, setFormData] = useState<FormDataState>(freshForm)

  // --- 🚀 데이터 불러오기 (Firebase Firestore) ---
  const fetchRecords = async (page: number = 1) => {
    setLoading(true);
    
    try {
      // 파이어베이스에서 시간 역순으로 전체 데이터 가져오기
      const q = query(collection(db, 'records'), orderBy('timestamp', 'desc'));
      const querySnapshot = await getDocs(q);
      
      const fetchedData: RecordData[] = querySnapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      })) as RecordData[];

      // 프론트엔드 연산기로 통계 도출

      setAllRecords(fetchedData)
      setAnalytics(calculateAnalytics(fetchedData))
      setCurrentPage(page)
      
      
    } catch (error) {
      console.error("데이터 로드 실패:", error);
      alert("데이터를 불러오지 못했습니다.");
    } finally {
      setLoading(false); 
    }
  };

  useEffect(() => {
    fetchRecords(1); 
  }, []);

  // ✅ [수정] BTC와 주식을 제외한 한도 사용량 프론트엔드 직접 계산 (아침 9시 기준 적용!)
  const calculatedLimitUsage = useMemo(() => {
    const usage = { daily: { SW: 0, HR: 0 }, monthly: { SW: 0, HR: 0 } };
    const now = new Date();

    // --- 1. 일일 한도 기준시간 계산 (아침 9시 ~ 다음날 아침 9시) ---
    const dailyLimitStart = new Date(now);
    if (now.getHours() < 9) { 
      // 현재 시간이 아침 9시 이전이면, 시작일은 '어제' 아침 9시
      dailyLimitStart.setDate(dailyLimitStart.getDate() - 1); 
    }
    dailyLimitStart.setHours(9, 0, 0, 0); // 09:00:00.000 세팅
    
    const dailyLimitEnd = new Date(dailyLimitStart);
    dailyLimitEnd.setDate(dailyLimitEnd.getDate() + 1); // 종료일은 시작일로부터 정확히 24시간 뒤

    // --- 2. 월간 한도 기준시간 계산 (매월 1일 아침 9시 ~ 다음달 1일 아침 9시) ---
    const monthlyLimitStart = new Date(now.getFullYear(), now.getMonth(), 1, 9, 0, 0);
    if (now.getDate() === 1 && now.getHours() < 9) { 
      monthlyLimitStart.setMonth(monthlyLimitStart.getMonth() - 1); 
    }
    const monthlyLimitEnd = new Date(monthlyLimitStart);
    monthlyLimitEnd.setMonth(monthlyLimitEnd.getMonth() + 1);

    allRecords.forEach(record => {
      // ✅ [조건 수정] 매수이면서 BTC/주식이 아니고, 사용자가 한도 포함(Y)을 선택한 경우에만 합산
      // record.isLimitIncluded !== false 로 체크하여 기존 데이터(undefined)도 포함되도록 함
      const isIncluded = record.type === 'buy' && 
                         record.target_currency !== 'BTC' && 
                         record.target_currency !== '주식' &&
                         record.isLimitIncluded !== false;

      if (isIncluded) {
        const recordDate = new Date(record.timestamp);
        const trader = record.trader as 'SW' | 'HR';

        if (usage.daily[trader] !== undefined && recordDate >= dailyLimitStart && recordDate < dailyLimitEnd) {
          usage.daily[trader] += record.base_amount;
        }
        if (usage.monthly[trader] !== undefined && recordDate >= monthlyLimitStart && recordDate < monthlyLimitEnd) {
          usage.monthly[trader] += record.base_amount;
      }
      }
    });

    return usage;
  }, [allRecords]);
  // '원화 환산' 자동 계산 로직 (기존 로직 유지)
  useEffect(() => {
    if (formData.currency === '주식') return;
    const amt = parseFloat(formData.foreignAmount || '0');
    const rate = parseFloat(formData.exchangeRate || '0');
    const feeAmt = parseFloat(formData.fee || '0'); 

    if (!isNaN(amt) && !isNaN(rate)) {
      let calc = amt * rate;
      if (formData.currency === 'BTC') {
        calc = formData.type === 'buy' ? calc + feeAmt : calc - feeAmt;
      } else if (formData.currency === 'JPY') {
        calc /= 100;
      }
      const newBaseAmount = Math.round(calc).toString();
      if (formData.baseAmount !== newBaseAmount) setFormData(prev => ({ ...prev, baseAmount: newBaseAmount }));
    } else if (formData.baseAmount !== '') {
      setFormData(prev => ({ ...prev, baseAmount: '' }));
    }
  }, [formData.foreignAmount, formData.exchangeRate, formData.fee, formData.currency, formData.type]);

  // 매도 가능한 매수 기록 찾기
  const availableBuyOptions = useMemo(() => {
    if (formData.type !== 'sell' || !formData.trader) return [];
    return allRecords.filter(r => 
        r.type === 'buy' && 
        r.trader === formData.trader && 
        r.target_currency === formData.currency &&
        !analytics.soldBuyIds.includes(r.id.toString())
    );
  }, [allRecords, formData.type, formData.trader, formData.currency, analytics.soldBuyIds]);

  // 입력 핸들러
  const handleInputChange = (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    let finalValue = value;
    
    if (['foreignAmount', 'exchangeRate', 'baseAmount', 'fee'].includes(name)) {
       finalValue = value.replace(/,/g, ''); 
       if (finalValue !== '' && finalValue !== '.' && isNaN(Number(finalValue))) return; 
    }

    setFormData(prev => {
      const updated = { ...prev, [name]: finalValue };
      if (name === 'linkedBuyId' && value) {
        const selectedBuy = allRecords.find(r => r.id.toString() === value);
        if (selectedBuy) updated.foreignAmount = selectedBuy.foreign_amount.toString();
      }
      return updated;
    });
  };

  // --- 🚀 저장 (Firebase Create / Update) ---
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!formData.trader) return alert('거래자를 선택해주세요.');
    if (formData.type === 'sell' && !formData.linkedBuyId) return alert('어떤 매수 건을 파는 것인지 선택해주세요.');
    
    setLoading(true);
    const isUpdate = !!formData.id;

    // ✅ [최종 수정] 자바스크립트의 영국 시간(UTC) 변환 자체를 무시하고, 화면에 보이는 텍스트 그대로 강제 조립!
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');

    // 사용자가 고른 달력 날짜에 현재 시간을 그냥 글자로 이어 붙여버립니다. (예: "2026-03-05T08:44:00.000Z")
    const fixedTimestamp = `${formData.date}T${hh}:${mm}:${ss}`;


    // 파이어베이스에 보낼 데이터 포장
    const payload = {
      trader: formData.trader,
      type: formData.type,
      target_currency: formData.currency,
      timestamp: fixedTimestamp,
      // ✅ [수정] 주식일 때는 외화, 환율, 수수료를 무조건 0으로 꽂아줍니다. base_amount만 중요!
      foreign_amount: formData.currency === '주식' ? 0 : parseFloat(formData.foreignAmount || '0'),
      exchange_rate: formData.currency === '주식' ? 0 : parseFloat(formData.exchangeRate || '0'),
      base_amount: parseInt(formData.baseAmount || '0', 10),
      linked_buy_id: formData.type === 'sell' ? formData.linkedBuyId : null,
      fee: formData.currency === '주식' ? 0 : parseFloat(formData.fee || '0'),
      isLimitIncluded: formData.isLimitIncluded,
    };

    try {
      if (isUpdate && formData.id) {
        // 기존 문서 수정
        await updateDoc(doc(db, 'records', formData.id), payload);
        alert('수정되었습니다!');
      } else {
        // 새 문서 추가
        await addDoc(collection(db, 'records'), payload);
        alert('저장되었습니다!');
      }

      await fetchRecords(isUpdate ? currentPage : 1)
      if (!isUpdate) setFilterTrader('all')
      go('내역')
      // ✅ [수정] 폼을 초기화할 때도 getLocalDateString()을 사용하도록 변경!
      setFormData(freshForm());
    } catch (error) {
      alert('작업 실패: ' + String(error));
    } finally {
      setLoading(false);
    }
  };

  // --- 🚀 삭제 (Firebase Delete) ---
  const handleDelete = async (id: string) => {
    if(!confirm("정말 삭제하시겠습니까?")) return;
    setLoading(true);
    try {
        await deleteDoc(doc(db, 'records', id));
        alert("삭제되었습니다.");
        await fetchRecords(currentPage);
    } catch(e) {
        alert("삭제 실패");
    } finally {
        setLoading(false);
    }
  };

  const handleEdit = (record: RecordData) => {
    if (record.type === 'sell') {
        alert("매도 기록은 데이터 꼬임 방지를 위해 삭제 후 다시 입력해주세요.");
        return;
    }
    setFormData({
        id: record.id,
        trader: record.trader,
        type: record.type,
        currency: record.target_currency,
        date: record.timestamp.substring(0, 10),
        foreignAmount: record.foreign_amount.toString(),
        exchangeRate: record.exchange_rate.toString(),
        baseAmount: record.base_amount.toString(),
        linkedBuyId: record.linked_buy_id || '',
        fee: record.fee ? record.fee.toString() : '',
        isLimitIncluded: record.isLimitIncluded !== false // 기존 데이터는 undefined이므로 true로 간주
    });

    go('거래 기록')
  };

  const formatDisplayValue = (value: string | number) => {
      if (value === null || value === undefined || value === '') return '';
      const strVal = String(value).replace(/,/g, ''); 
      if (strVal === '.') return '.'; 
      const parts = strVal.split('.');
      parts[0] = Number(parts[0]).toLocaleString(); 
      return parts.length > 1 ? `${parts[0]}.${parts[1]}` : parts[0];
  };


  const history = filterTrader === 'all' ? allRecords : allRecords.filter(r => r.trader === filterTrader)
  const totalPages = Math.max(1, Math.ceil(history.length / 50))
  const currentPage = Math.min(pageNumber, totalPages)
  const displayedRecords = history.slice((currentPage-1)*50, currentPage*50)
  function filterBy(trader: string) {
    setFilterTrader(trader)
    setCurrentPage(1)
  }


  // ------------------------------------------------------------------
  // 📈 [신규] 통화별 환율 매수 건수 차트 로직
  // ------------------------------------------------------------------
  // 1. 콤보박스에서 선택한 통화를 기억할 상태
  const [selectedChartCurrency, setSelectedChartCurrency] = useState<string>('');

  // 2. 선택된 통화에 맞춰 차트 데이터를 가공
  const chartData = useMemo(() => {
    // 선택된 통화가 없으면 빈 배열 반환
    if (!selectedChartCurrency) return [];

    const counts: { [key: number]: number } = {};

    allRecords.forEach(record => {
      // '매수' 이면서 콤보박스에서 '선택한 통화'와 일치하는 것만 쏙쏙 뽑기
      if (record.type === 'buy' && record.target_currency === selectedChartCurrency) {
        
        // 원단위 미만 절사 (예: 930.45 -> 930)
        const rateLevel = Math.floor(record.exchange_rate);
        
        // 해당 환율대에 기존 카운트가 있으면 +1, 없으면 1로 시작
        counts[rateLevel] = (counts[rateLevel] || 0) + 1;
      }
    });

    // 객체 형태의 데이터를 차트가 좋아하는 배열 형태로 변환하고, 환율순으로 오름차순 정렬
    return Object.keys(counts)
      .map(key => ({
        rateLabel: `${Number(key).toLocaleString()}원`, // X축에 보여줄 예쁜 글자
        rateValue: Number(key),                         // 정렬을 위한 실제 숫자
        count: counts[Number(key)]                      // Y축에 올라갈 거래 건수 막대 높이
      }))
      .sort((a, b) => a.rateValue - b.rateValue);
      
  }, [allRecords, selectedChartCurrency]);
  // ------------------------------------------------------------------


  const months = Array.from({length:6},(_,i)=>{
    const now = new Date()
    const date = new Date(now.getFullYear(),now.getMonth()-5+i,1)
    const key = date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0')
    return {key, label:date.getMonth()+1+'월', value:analytics.monthlyPL[key] ?? 0}
  })
  const max = Math.max(1,...months.map(m=>m.value))
  const min = Math.min(0,...months.map(m=>m.value))
  const assets = useMemo(()=>{
    const costs = new Map<string,number>()
    const sold = new Set(analytics.soldBuyIds)
    allRecords.forEach(r=>{
      if (r.type==='buy' && !sold.has(r.id)) costs.set(r.target_currency,(costs.get(r.target_currency)??0)+r.base_amount)
    })
    return [...costs].sort((a,b)=>b[1]-a[1])
  },[allRecords,analytics])
  const portfolio = <section>
    <div className="row"><h2>보유 자산</h2>{screen==='홈' ? <button className="link" onClick={()=>go('자산')}>전체 보기 ›</button> : <small>매수 원금 기준</small>}</div>
    {!assets.length && <p className="empty">보유 중인 자산이 없어요.</p>}
    {assets.slice(0,screen==='홈'?3:undefined).map(([symbol,cost])=>
      <div className="asset" key={symbol}><span>{signs[symbol]??symbol}</span>
      <div><b>{symbol==='주식'?'주식':analytics.holdings[symbol].toLocaleString('ko-KR',{maximumFractionDigits:10})+' '+symbol}</b>
      {symbol!=='주식' && <small>{symbol==='JPY'?'100엔당 ':''}평균 {analytics.avgBuyPrices[symbol].toLocaleString('ko-KR',{maximumFractionDigits:2})}원</small>}</div>
      <b>{won(cost)}</b></div>)}
  </section>
  const tools = <div className="tools">
    <button onClick={()=>go('거래 기록')}>{formData.id?'수정 이어가기':'＋ 거래 기록'}</button>
    <button onClick={()=>go('환율 계산기')}>환율 계산기</button>
    <button onClick={()=>go('환전 한도')}>환전 한도</button>
  </div>
  return <div id="app">
    {loading && <div id="loading-overlay" role="status" aria-label="불러오는 중"><div className="spinner"/></div>}
    <header>
      <button onClick={()=>go('홈')}><i className="mark" aria-hidden="true"/><h1>이서준서네 부자되기</h1></button>
      <button className="avatar" aria-label={defaultTrader+' 계정 메뉴'} onClick={()=>go('더보기')}>{defaultTrader}</button>
    </header>
    <main key={screen}>
    {screen==='홈' && <div className="overview">
      <div className="hero">
        <span>누적 실현손익</span><strong>{signed(analytics.totalPL)}</strong>
        <div className="duo"><div>이번 달<b>{signed(analytics.currentMonthPL)}</b></div>
        <div>오늘<b>{signed(analytics.todayPL)}</b></div></div>
      </div>
      {tools}
      <section className="monthly">
        <div className="row"><h2>월별 실현손익</h2><button className="link" onClick={()=>go('분석')}>최근 6개월 ›</button></div>
        <button className="bars" onClick={()=>go('분석')}>
          {months.map(m=><span key={m.key} className="monthRow">
            <span>{m.label}</span>
            <span className="track" aria-hidden="true">
              <i style={{left:100*(-min)/(max-min)+'%'}}/>
              <b className={m.value<0?'negative':''} style={{
                left:100*(Math.min(0,m.value)-min)/(max-min)+'%',
                width:100*Math.abs(m.value)/(max-min)+'%'
              }}/>
            </span>
            <strong className={m.value>0?'profit':m.value<0?'loss':''}>{signed(m.value)}</strong>
          </span>)}
        </button>
      </section>
      {portfolio}
      <LimitStatus limitUsage={calculatedLimitUsage} />
    </div>}
    {screen==='자산' && <>
      <div className="hero"><span>총 매수 원금</span><strong>{won(assets.reduce((n,[,v])=>n+v,0))}</strong></div>
      {tools}{portfolio}
        <HoldingsStatus defaultTrader={defaultTrader} records={allRecords} soldBuyIds={analytics.soldBuyIds} />

    </>}
    {screen==='더보기' && <section className="menu"><h2>{defaultTrader} 계정</h2>
      {(['거래 기록','환율 계산기','환전 한도','내역','분석'] as const).map(item=><button key={item} onClick={()=>go(item)}>{item}<span aria-hidden="true">›</span></button>)}
      <button onClick={logout}>로그아웃</button></section>}
    {screen==='환전 한도' && <><LimitStatus limitUsage={calculatedLimitUsage}/><p className="empty">일 한도는 매일 오전 9시, 월 한도는 매월 1일 오전 9시에 갱신돼요.</p></>}
    {screen==='환율 계산기' &&
        <Calculator defaultTrader={defaultTrader} records={allRecords} soldBuyIds={analytics.soldBuyIds} />

    }
    {screen==='거래 기록' && <>
        <section className="form-section">
          <form onSubmit={handleSubmit}>
            <fieldset>
              <legend>{formData.id ? '기록 수정' : '거래 기록'}</legend>
              
              <div className="form-group">
                <label>거래자</label>
                <div className="button-group">
                  {['SW', 'HR'].map(t => (
                    <button key={t} type="button" className={`btn-trader ${formData.trader === t ? 'active' : ''}`} onClick={() => setFormData({...formData, trader: t, linkedBuyId: t===formData.trader ? formData.linkedBuyId : ""})}>{t}</button>
                  ))}
                </div>
              </div>

              <div className="form-group">
                <label>거래 종목</label>
                <div className="button-group">
                  {['USD', 'JPY', 'EUR', 'CAD', 'AUD', 'NZD', 'HKD', 'SGD', 'BTC', '주식'].map(c => (
                    <button key={c} type="button" className={`btn-currency ${formData.currency === c ? 'active' : ''}`} onClick={() => setFormData({...formData, currency: c, linkedBuyId: c===formData.currency ? formData.linkedBuyId : ""})}>{c}</button>
                  ))}
                </div>
              </div>

              <div className="form-group">
                <label>거래 종류</label>
                <div className="button-group">
                    <button type="button" className={`btn-type ${formData.type === 'buy' ? 'active' : ''}`} onClick={() => setFormData({...formData, type: 'buy', linkedBuyId: ''})}>매수</button>
                    <button type="button" className={`btn-type ${formData.type === 'sell' ? 'active' : ''}`} onClick={() => setFormData({...formData, type: 'sell'})}>매도</button>
                </div>
              </div>

              {formData.type === 'sell' && (
                  <div className="form-group">
                      <label>매수 건 선택</label>
                      <select name="linkedBuyId" value={formData.linkedBuyId} onChange={handleInputChange} style={{ width: '100%', padding: '10px' }}>
                          <option value="">-- 어떤 매수 건을 파시나요? --</option>
                          {availableBuyOptions.map(opt => (
                              <option key={opt.id} value={opt.id}>
                                  {opt.timestamp.substring(0, 10)} / {opt.target_currency} {opt.foreign_amount.toLocaleString()} (환율: {opt.exchange_rate}) | {Math.round(opt.base_amount).toLocaleString()}원
                              </option>
                          ))}
                      </select>
                  </div>
              )}

              <div className="form-group">
                 <label>거래 날짜</label>
                 <input type="date" name="date" value={formData.date} onChange={handleInputChange} />
              </div>

              {formData.currency !== '주식' ? (
                <>
                  <div className="form-row">
                    <div className="form-group">
                       <label>금액 (외화)</label>
                       <input type="text" inputMode="decimal" name="foreignAmount" value={formatDisplayValue(formData.foreignAmount)} onChange={handleInputChange} placeholder="예: 100" />
                    </div>
                    <div className="form-group">
                       <label>환율</label>
                       <input type="text" inputMode="decimal" name="exchangeRate" value={formatDisplayValue(formData.exchangeRate)} onChange={handleInputChange} placeholder="예: 1300" />
                    </div>
                  </div>
                  
                  {formData.currency === 'BTC' && (
                      <div className="form-group" style={{ marginTop: '10px', marginBottom: '15px' }}>
                         <label style={{ color: '#e67e22', fontWeight: 'bold' }}>수수료 (원화)</label>
                         <input type="text" inputMode="decimal" name="fee" value={formatDisplayValue(formData.fee)} onChange={handleInputChange} placeholder="예: 5000" style={{ borderColor: '#e67e22' }} />
                      </div>
                  )}    
                   <div className="form-group">
                       <label>원화 환산</label>
                       <input type="text" inputMode="decimal" name="baseAmount" value={formatDisplayValue(formData.baseAmount)} readOnly placeholder="자동 계산" />
                    </div>
                    {/* ✅ 한도 포함 여부 선택 UI 추가 */}
                    {formData.currency !== 'BTC' && formData.currency !== '주식' && (
                      <div className="form-group">
                        <label>한도 포함 여부</label>
                        <div className="button-group">
                          <button 
                            type="button" 
                            className={`btn-type ${formData.isLimitIncluded ? 'active' : ''}`} 
                            onClick={() => setFormData({ ...formData, isLimitIncluded: true })}
                          >
                            Y (포함)
                          </button>
                          <button 
                            type="button" 
                            className={`btn-type ${!formData.isLimitIncluded ? 'active' : ''}`} 
                            onClick={() => setFormData({ ...formData, isLimitIncluded: false })}
                          >
                            N (미포함)
                          </button>
                        </div>
                      </div>
                    )}
                </>
                ) : (
                /* ✅ [추가] 통화가 '주식'일 때만 노출되는 단일 입력창! */
                <div className="form-group">
                   <label style={{ color: '#265ef6', fontWeight: 'bold' }}>거래 금액</label>
                   <input 
                     type="text" 
                     inputMode="decimal"
                     name="baseAmount" 
                     value={formatDisplayValue(formData.baseAmount)} 
                     onChange={handleInputChange} 
                     placeholder="예: 1000000" 
                     style={{ borderColor: '#265ef6' }} 
                   />
                </div>
              )}
              <button type="submit">{formData.id ? '수정 완료' : '저장하기'}</button>
              {formData.id && (
                <button type="button" onClick={() => go('내역')} style={{ marginTop: '10px', background: '#95a5a6' }}>취소</button>)}
            </fieldset>
          </form>
        </section>
        

    </>}
    {screen==='분석' && <>
      <section><Suspense fallback="차트 준비 중…"><MonthlyChart monthlyData={analytics.monthlyPL}/></Suspense></section>
      <section><h2>최근 6개월 손익</h2>{months.slice().reverse().map(m=><div key={m.key} className="row detail">{m.key}<b className={m.value>0?'profit':m.value<0?'loss':''}>{signed(m.value)}</b></div>)}</section>
      <section className="rates">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
          <h2 style={{ margin: 0 }}>환율별 매수 건수</h2>
          
          {/* 통화 선택 콤보박스 */}
          <select
            value={selectedChartCurrency}
            onChange={(e) => setSelectedChartCurrency(e.target.value)}
            style={{ padding: '8px 15px', fontSize: '15px', borderRadius: '5px', border: '1px solid #ccc', outline: 'none', cursor: 'pointer' }}
          >
            <option value="">통화 선택</option>
            {['USD', 'JPY', 'EUR', 'CAD', 'AUD', 'NZD', 'HKD', 'SGD', 'BTC', '주식'].map(c => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>

        {/* 차트 그려주는 부분 (통화가 선택되었을 때만 노출) */}
        {selectedChartCurrency && chartData.length > 0 ? (
          <div style={{ width: '100%', height: '300px' }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 20, right: 30, left: -20, bottom: 0 }}>
                {/* 배경 점선 */}
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eee" />
                {/* X축 (환율) */}
                <XAxis dataKey="rateLabel" tick={{ fontSize: 12, fill: '#666' }} />
                {/* Y축 (건수) - 정수만 나오도록 allowDecimals=false */}
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#666' }} />
                {/* 마우스 올렸을 때 뜨는 정보창 */}
                <Tooltip 
                  cursor={{ fill: 'rgba(0,0,0,0.05)' }}
                  formatter={(value) => [`${value}건`, '매수']}
                />
                {/* 실제 세로 막대기 */}
                <Bar dataKey="count" fill="#265ef6" radius={[4, 4, 0, 0]} barSize={40} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : selectedChartCurrency ? (
          <p style={{ textAlign: 'center', color: '#999', padding: '40px 0' }}>해당 통화의 매수 기록이 없습니다.</p>
        ) : (
          <p style={{ textAlign: 'center', color: '#999', padding: '40px 0' }}>위 콤보박스에서 통화를 선택하시면 분석 차트가 표시됩니다.</p>
        )}
      </section>

    </>}
    {screen==='내역' && <>
      {tools}
        <section className="list-section">
          <h2>거래 내역</h2>
          <div className="filter-controls">
             <button className={`filter-btn ${filterTrader === 'all' ? 'active' : ''}`} onClick={() => filterBy('all')}>전체</button>
             <button className={`filter-btn ${filterTrader === 'SW' ? 'active' : ''}`} onClick={() => filterBy('SW')}>SW</button>
             <button className={`filter-btn ${filterTrader === 'HR' ? 'active' : ''}`} onClick={() => filterBy('HR')}>HR</button>
          </div>
          
          {!displayedRecords.length && <p className="empty">표시할 거래가 없어요.</p>}<div className="table-container">
            <table className="record-table">
              <thead>
                <tr>
                  <th>날짜</th>
                  <th>거래자</th>
                  <th>통화</th>
                  <th>금액</th>
                  <th>환율</th>
                  <th>원화금액</th>
                  <th>타입</th>
                  <th>손익</th>
                  <th>관리</th>
                </tr>
              </thead>
              <tbody>
                {displayedRecords.map(record => {
                  const isSoldBuy = record.type === 'buy' && analytics.soldBuyIds.includes(record.id.toString());
                  
                  let calculatedPL = record.pl; 
                  let linkedBuy = null; 

                  if (record.type === 'sell' && record.linked_buy_id) {
                      linkedBuy = allRecords.find(r => r.id.toString() === record.linked_buy_id);
                      if (calculatedPL === undefined && linkedBuy) {
                          calculatedPL = record.base_amount - linkedBuy.base_amount;
                      }
                  }

                  return (
                    <Fragment key={record.id}>
                      <tr className={isSoldBuy ? 'record-completed' : ''}>
                        <td>{record.timestamp.substring(0, 10)}</td>
                        <td>{record.trader}</td>
                        <td>{record.target_currency}</td>
                        <td className="record-foreign-amount">
                          {record.target_currency === 'BTC' ? record.foreign_amount : Number(record.foreign_amount).toLocaleString()}</td>
                        <td className="record-rate">{Number(record.exchange_rate).toLocaleString()}</td>
                        <td className="record-base-amount">{Math.round(record.base_amount).toLocaleString()}</td>
                        <td style={{ color: record.type === 'buy' ? '#3498db' : '#e74c3c', fontWeight: 'bold' }}>
                          {record.type === 'buy' ? '매수' : '매도'}{isSoldBuy && <span className="soldTag">매도 완료</span>}
                        </td>
                        <td className={`record-pl ${calculatedPL && calculatedPL > 0 ? 'profit' : calculatedPL && calculatedPL < 0 ? 'loss' : ''}`}>
                          {record.type === 'sell' && calculatedPL !== undefined
                            ? `${Math.round(calculatedPL).toLocaleString()}`
                            : '-'}
                        </td>
                        <td className="record-actions">
                            <button className="edit-btn" onClick={() => handleEdit(record)}>수정</button>
                            <button className="delete-btn" onClick={() => handleDelete(record.id)}>삭제</button>
                        </td>
                      </tr>
                      {record.type === 'sell' && linkedBuy && (
                        <tr className="linked-buy-row">
                          <td colSpan={3} className="link-arrow">
                            ↳ 매수 원본
                          </td>
                          <td colSpan={6} className="linked-buy-details">
                            {linkedBuy.timestamp.substring(0, 10)} | 금액: {linkedBuy.target_currency === 'BTC' ? linkedBuy.foreign_amount : Number(linkedBuy.foreign_amount).toLocaleString()} {linkedBuy.target_currency} | 환율: {Number(linkedBuy.exchange_rate).toLocaleString()} | 원화: {Math.round(linkedBuy.base_amount).toLocaleString()}원
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          
          <div className="pagination-controls">
              <button disabled={currentPage === 1} onClick={() => setCurrentPage(currentPage - 1)}>이전</button>
              <span id="page-info">Page {currentPage} / {totalPages}</span>
              <button disabled={currentPage === totalPages} onClick={() => setCurrentPage(currentPage + 1)}>다음</button>
          </div>

        </section>
    </>}
    </main>
    <nav aria-label="주 메뉴">{navItems.map(([name,path])=><button key={name} aria-current={screen===name?'page':undefined} onClick={()=>go(name)}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path}/></svg>{name}
    </button>)}</nav>
  </div>
}
export default App
