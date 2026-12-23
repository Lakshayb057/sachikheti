import React, { useState, useEffect } from 'react';
import { ArrowRight } from 'lucide-react';
import { getSocket } from '../lib/socket';

export const DIRECTORS = [
  {
    id: 1,
    name: 'Paramjit Singh',
    designation: 'MANAGING DIRECTOR',
    company: 'Lamma Farmer Producer Co. Ltd.',
    imageUrl: '/assets/directors/paramjit-singh.jpg',
    badge: 'Executive Leadership',
    description: 'Spearheading farmer producer governance, strategic operations, and visionary leadership for LFPC.',
  },
  {
    id: 2,
    name: 'Virpal Kaur',
    designation: 'HEAD OF OPERATIONS',
    company: 'Lamma Farmer Producer Co. Ltd.',
    imageUrl: '/assets/directors/virpal-kaur.jpg',
    badge: 'Operations & Quality',
    description: 'Directing authentic Vedic Bilona processing, cold-press oil extraction, and strict batch hygiene standards.',
  },
  {
    id: 3,
    name: 'Malkit Singh',
    designation: 'PROCUREMENT HEAD',
    company: 'Lamma Farmer Producer Co. Ltd.',
    imageUrl: '/assets/directors/malkit-singh.jpg',
    badge: 'Farm-Gate Sourcing',
    description: 'Leading grassroots farm-gate procurement, fair farmer compensations, and pure organic crop aggregation.',
  },
  {
    id: 4,
    name: 'Harinder Singh Dhillon',
    designation: 'HEAD OF MARKETING & SALES',
    company: 'Lamma Farmer Producer Co. Ltd.',
    imageUrl: '/assets/directors/harinder-singh-dhillon.jpg',
    badge: 'Marketing & Reach',
    description: 'Expanding direct farm-to-consumer reach, modern digital channels, and transparent marketplace trust.',
  },
  {
    id: 5,
    name: 'Kamaljeet Kaur Dhillon',
    designation: 'DIRECTOR',
    company: 'Lamma Farmer Producer Co. Ltd.',
    imageUrl: '/assets/directors/kamaljeet-kaur-dhillon.jpg',
    badge: 'Board Director',
    description: 'Championing rural women farmer entrepreneurship, sustainable farming practices, and community welfare.',
  },
];

export default function LeadershipSection({
  showHeader = true,
  className = '',
  limit = null,
  onNavigateLeaders,
}) {
  const [leaders, setLeaders] = useState(DIRECTORS);

  const fetchLeaders = () => {
    fetch('/api/leaders')
      .then((res) => res.json())
      .then((data) => {
        if (data.success && Array.isArray(data.data) && data.data.length > 0) {
          setLeaders(data.data);
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    fetchLeaders();

    const socket = getSocket();
    if (!socket) return;

    socket.on('leaders:updated', fetchLeaders);
    return () => {
      socket.off('leaders:updated', fetchLeaders);
    };
  }, []);

  const displayedDirectors = limit ? leaders.slice(0, limit) : leaders;
  const isLimited = limit && limit < leaders.length;

  const renderDirectorCard = (director) => {
    const displayName = director.titleCase || director.name;
    const imgSrc = director.imageUrl || director.image || '/assets/brand/sachi-kheti-emblem.jpg';
    const companyName = director.company || 'Lamma Farmer Producer Co. Ltd.';

    return (
      <div key={director.id} className="director-card">
        <img
          src={imgSrc}
          alt={`${displayName} - ${director.displayRole || director.designation}`}
          className="director-bg-img"
          loading="lazy"
        />
        <div className="director-card-overlay" />
        <div className="director-card-body">
          <span className="director-designation">{director.designation}</span>
          <h3 className="director-name">{displayName}</h3>
          <div className="director-company">{companyName}</div>
          <p className="director-desc">{director.description}</p>
        </div>
      </div>
    );
  };

  return (
    <section id="leadership" className={`leadership-section ${className}`}>
      <div className="container">
        {showHeader && (
          <div className="leadership-header">
            <h2 className="leadership-h2">
              {isLimited ? 'Company Executive Leadership' : 'Board of Directors & Management'}
            </h2>
            <p className="leadership-subtitle">
              Officially incorporated under <strong>Lamma Farmer Producer Company Limited (LFPC)</strong>.
              Guided by dedicated agricultural producers ensuring 100% farm-gate honesty and purity.
            </p>
          </div>
        )}

        {limit === 2 ? (
          <div className="directors-grid directors-2col">
            {displayedDirectors.map(renderDirectorCard)}
          </div>
        ) : (
          <div className="directors-tiered-wrapper">
            <div className="directors-row directors-row-top">
              {displayedDirectors.slice(0, 3).map(renderDirectorCard)}
            </div>
            {displayedDirectors.length > 3 && (
              <div className="directors-row directors-row-bottom">
                {displayedDirectors.slice(3).map(renderDirectorCard)}
              </div>
            )}
          </div>
        )}

        {isLimited && (
          <div style={{ textAlign: 'center', marginTop: '36px' }}>
            <button
              onClick={() => {
                if (onNavigateLeaders) onNavigateLeaders();
                else window.location.href = '/leaders';
              }}
              className="btn btn-secondary btn-md"
            >
              <span>View All {leaders.length} Board Directors & Governance</span>
              <ArrowRight size={16} />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
