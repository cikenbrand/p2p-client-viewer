import { createSearchParams, Navigate, Route, Routes, useParams } from 'react-router-dom';
import Home from './Home.jsx';
import Viewer from './Viewer.jsx';

function WatchLegacyRedirect() {
  const { roomId } = useParams();
  return (
    <Navigate
      to={{ pathname: '/watch/', search: `?${createSearchParams({ room: roomId }).toString()}` }}
      replace
    />
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/watch/:roomId" element={<WatchLegacyRedirect />} />
      <Route path="/watch" element={<Viewer />} />
      <Route path="/watch/" element={<Viewer />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
