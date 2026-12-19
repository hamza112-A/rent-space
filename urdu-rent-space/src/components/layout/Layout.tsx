import React from 'react';
import Header from './Header';
import Footer from './Footer';
import ChatWidget from '@/components/chat/ChatWidget';

interface LayoutProps {
  children: React.ReactNode;
  hideFooter?: boolean;
}

const Layout: React.FC<LayoutProps> = ({ children, hideFooter = false }) => {
  return (
    <div className="flex flex-col min-h-screen">
      <Header />
      <main className="flex-1">
        {children}
      </main>
      {!hideFooter && <Footer />}
      <ChatWidget />
    </div>
  );
};

export default Layout;
