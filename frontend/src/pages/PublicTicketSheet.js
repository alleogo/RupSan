import React, { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import Card from '../components/Card';
import { JourneySheets, LegacySheet, ViewSwitch, useView } from '../components/TicketSheet';
import Itinerary from '../components/Itinerary';
import { ticketSheetApi } from '../utils/api';

// A yatra's seat allotment sheet opened from a share link: view only, no sign-in needed
const PublicTicketSheet = () => {
  const { token } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [view, setView] = useView(`seatView:public:${token}`);

  useEffect(() => {
    ticketSheetApi.publicView(token)
      .then(res => setData(res.data))
      .catch(err => setError(err.response?.data?.message || 'Could not load this sheet.'));
  }, [token]);

  const date = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

  return (
    <div className="animate-fade-in" style={{ padding: '24px', maxWidth: '1200px', margin: '0 auto' }}>
      {error ? (
        <Card><h2 style={{ marginBottom: '8px' }}>Seat allotment &amp; itinerary</h2><p>{error}</p></Card>
      ) : !data ? (
        <p>Loading…</p>
      ) : (
        <>
          <h1 style={{ fontSize: '1.8rem', marginBottom: '6px' }}>{data.yatra.title}</h1>
          <p style={{ marginBottom: '20px' }}>📍 {data.yatra.destination} · 📅 {date(data.yatra.startDate)} – {date(data.yatra.endDate)}</p>
          <Card>
            <h2 style={{ marginBottom: '12px' }}>Seat Allotment &amp; Itinerary</h2>
            <ViewSwitch view={view} onChange={setView} />
            {view === 'itinerary' ? (
              <Itinerary journeys={data.journeys} items={data.itinerary || []} yatra={data.yatra} title={data.yatra.title} />
            ) : (<>
            {data.updatedAt && (
              <p style={{ fontSize: '0.8rem', marginBottom: '14px' }}>Last allotted {new Date(data.updatedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</p>
            )}
            {data.journeys.length
              ? <JourneySheets journeys={data.journeys} merges={data.merges} storageKey={`seatJourney:public:${token}`} title={data.yatra.title} />
              : <p>Nothing has been allotted yet.</p>}
            {data.legacy && <LegacySheet sheet={data.legacy} title={data.yatra.title} />}
            </>)}
          </Card>
        </>
      )}
    </div>
  );
};

export default PublicTicketSheet;
