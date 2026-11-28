import React, { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import Card from '../components/Card';
import Button from '../components/Button';
import { SheetTable, downloadSheetCsv } from '../components/TicketSheet';
import { ticketSheetApi } from '../utils/api';

// A yatra's ticket allotment sheet opened from a share link: view only, no sign-in needed
const PublicTicketSheet = () => {
  const { token } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    ticketSheetApi.publicView(token)
      .then(res => setData(res.data))
      .catch(err => setError(err.response?.data?.message || 'Could not load this sheet.'));
  }, [token]);

  const date = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

  return (
    <div className="animate-fade-in" style={{ padding: '24px', maxWidth: '1200px', margin: '0 auto' }}>
      {error ? (
        <Card><h2 style={{ marginBottom: '8px' }}>Ticket sheet</h2><p>{error}</p></Card>
      ) : !data ? (
        <p>Loading…</p>
      ) : (
        <>
          <h1 style={{ fontSize: '1.8rem', marginBottom: '6px' }}>{data.yatra.title}</h1>
          <p style={{ marginBottom: '20px' }}>📍 {data.yatra.destination} · 📅 {date(data.yatra.startDate)} – {date(data.yatra.endDate)}</p>
          <Card>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap', gap: '10px' }}>
              <h2>Ticket Allotment</h2>
              {data.sheet.rows.length > 0 && <Button variant="default" style={{ width: 'auto' }} onClick={() => downloadSheetCsv(data.sheet, data.yatra.title)}>⬇ CSV</Button>}
            </div>
            {data.sheet.updatedAt && (
              <p style={{ fontSize: '0.8rem', marginBottom: '14px' }}>Last updated {new Date(data.sheet.updatedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</p>
            )}
            <SheetTable sheet={data.sheet} />
          </Card>
        </>
      )}
    </div>
  );
};

export default PublicTicketSheet;
