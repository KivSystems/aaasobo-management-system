import React from "react";
import styles from "./Modal.module.scss";
import { XMarkIcon } from "@heroicons/react/24/outline";

interface ModalProps {
  isOpen: boolean;
  onClose?: () => void;
  children?: React.ReactNode;
  className?: string;
  overlayClosable?: boolean;
  maxHeight?: string;
  padding?: string;
}

const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  children,
  className,
  overlayClosable = false,
  maxHeight,
  padding,
}) => {
  if (!isOpen) return null;

  const handleOverlayClick = () => {
    if (overlayClosable && onClose) {
      onClose();
    }
  };

  const modalStyle = {
    "--modal-padding": padding,
    "--modal-height": maxHeight,
  } as React.CSSProperties;

  return (
    <div
      className={`${styles.modalOverlay} ${className ? styles[className] : ""} `}
      style={modalStyle}
      onClick={handleOverlayClick}
    >
      <div
        className={styles.modalContent}
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        {onClose && (
          <button
            type="button"
            aria-label="Close"
            className={styles.closeButton}
            onClick={onClose}
          >
            <XMarkIcon strokeWidth={2.5} aria-hidden="true" />
          </button>
        )}
        <div className={styles.modalBody}>{children}</div>
      </div>
    </div>
  );
};

export default Modal;
